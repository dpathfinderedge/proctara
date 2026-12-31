import { paymentPage, paymentSummary } from "@proctara/contracts";
import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";
import { denied } from "../identity/errors.js";
import {
  audit,
  readWorkspace,
  type Actor,
  type Tx,
} from "../identity/tenancy.js";
import { priceView } from "./overview.js";
import { PaymentReceipt } from "./receipt.js";

async function scope(tx: Tx, actor: Actor) {
  if (!actor.activeOrganizationId) throw denied();
  const member = await readWorkspace(
    tx,
    actor,
    actor.activeOrganizationId,
    true,
  );
  if (member.removedAt) throw denied();
  return member.organizationId;
}

export const paymentFields = {
  receiptId: true,
  paidAt: true,
  periodStart: true,
  change: { select: { state: true, tier: true, periodEnd: true, price: true } },
} satisfies Prisma.SubscriptionPaymentSelect;

export function recordedPayment(
  row: Prisma.SubscriptionPaymentGetPayload<{ select: typeof paymentFields }>,
) {
  const { change, receiptId, periodStart, paidAt } = row;
  if (
    change.state !== "active" ||
    !change.price ||
    !change.periodEnd ||
    periodStart > paidAt ||
    change.periodEnd <= paidAt
  )
    throw Error("Invalid payment history");
  return paymentSummary.parse({
    receiptId,
    tier: change.tier ?? "custom",
    price: priceView(change.price),
    paidAt: paidAt.toISOString(),
    periodStart: periodStart.toISOString(),
    periodEnd: change.periodEnd.toISOString(),
  });
}

export async function listPayments(tx: Tx, actor: Actor, query: unknown) {
  const organizationId = await scope(tx, actor);
  const { after } = z.strictObject({ after: z.uuid().optional() }).parse(query);
  const cursor = after
    ? await tx.subscriptionPayment.findFirst({
        where: { organizationId, receiptId: after },
        select: { paidAt: true, receiptId: true },
      })
    : null;
  if (after && !cursor) throw denied();
  const rows = await tx.subscriptionPayment.findMany({
    where: {
      organizationId,
      ...(cursor
        ? {
            OR: [
              { paidAt: { lt: cursor.paidAt } },
              { paidAt: cursor.paidAt, receiptId: { lt: cursor.receiptId } },
            ],
          }
        : {}),
    },
    select: paymentFields,
    orderBy: [{ paidAt: "desc" }, { receiptId: "desc" }],
    take: 11,
  });
  return paymentPage.parse({
    items: rows.slice(0, 10).map(recordedPayment),
    next: rows.length > 10 ? rows[9]?.receiptId : null,
  });
}

export async function paymentReceipt(tx: Tx, actor: Actor, receiptId: string) {
  const organizationId = await scope(tx, actor);
  const row = await tx.subscriptionPayment.findFirst({
    where: { organizationId, receiptId },
    select: { ...paymentFields, workspaceName: true },
  });
  if (!row) throw denied();
  const receipt = new PaymentReceipt(recordedPayment(row), row.workspaceName);
  await audit(tx, actor.user.id, organizationId, "payment.receipt", receiptId);
  return receipt;
}
