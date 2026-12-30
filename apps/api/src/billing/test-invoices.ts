import { z } from "zod";
import { testInvoice, testInvoicePage, testReceipt } from "@proctara/contracts";
import {
  type Actor,
  type Tx,
  readWorkspace,
  audit,
} from "../identity/tenancy.js";
import { denied } from "../identity/errors.js";
import type { Environment } from "../config.js";
import type {
  TestRenewal,
  TestInvoice,
  TestCheckout,
} from "../generated/prisma/client.js";
import { logger } from "../logger.js";
import { testKey } from "./paystack.js";
import type { InvoiceUpdate } from "./paystack-invoices.js";

export function invoiceCanChange(
  previous: TestInvoice["state"] | undefined,
  next: TestInvoice["state"],
) {
  if (previous === "reversed") return false;
  if (previous === "paid") return next === "paid" || next === "reversed";
  // A partial recovery snapshot is not evidence that a failure was resolved.
  if (previous === "attention")
    return next !== "pending" && next !== "unverified";
  return true;
}

// Called under the renewal version claim in the worker's transaction.
export async function recordInvoices(
  tx: Tx,
  row: TestRenewal & { checkout: TestCheckout },
  updates: InvoiceUpdate[],
) {
  if (!updates.length) return;
  const { organizationId, checkoutId } = row;
  const existing = await tx.testInvoice.findMany({
    where: {
      organizationId,
      checkoutId,
      OR: [
        { invoiceCode: { in: updates.map((u) => u.invoiceCode) } },
        {
          providerId: {
            in: updates.flatMap((item) =>
              item.providerId ? [item.providerId] : [],
            ),
          },
        },
      ],
    },
  });
  const assigned = new Map(
    existing
      .filter((i) => i.providerId)
      .map((i) => [i.providerId, i.invoiceCode]),
  );
  // The renewal claim serializes one checkout, but payment IDs are global.
  // Reserve new links in a stable order before checking other checkouts.
  // Only the incoming identifiers are compared, never another tenant's data.
  const links = [
    ...new Set(
      updates.flatMap((item) =>
        item.providerId && !assigned.has(item.providerId)
          ? [item.providerId]
          : [],
      ),
    ),
  ].sort();
  for (const id of links)
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${id},4712))`;
  const taken = links.length
    ? await tx.testInvoice.findMany({
        where: { providerId: { in: links } },
        select: { providerId: true },
      })
    : [];
  for (const item of updates) {
    if (
      item.providerId &&
      (taken.some((link) => link.providerId === item.providerId) ||
        (assigned.has(item.providerId) &&
          assigned.get(item.providerId) !== item.invoiceCode))
    ) {
      logger.warn("Test transaction is already tied to another invoice");
      continue;
    }
    const prior = existing.find((e) => e.invoiceCode === item.invoiceCode);
    if (prior) {
      if (!invoiceCanChange(prior.state, item.state)) continue;
      if (
        prior.periodStart.getTime() !== item.periodStart.getTime() ||
        prior.periodEnd.getTime() !== item.periodEnd.getTime() ||
        (prior.providerId && prior.providerId !== item.providerId) ||
        (prior.paidAt &&
          item.paidAt &&
          prior.paidAt.getTime() !== item.paidAt.getTime())
      ) {
        logger.warn("Conflicting test invoice identity");
        continue;
      }
    }
    let targetId: string;
    if (prior) {
      targetId = prior.id;
      await tx.testInvoice.update({
        where: { id: prior.id, organizationId },
        data: {
          state: item.state,
          providerId: item.providerId,
          paidAt: item.paidAt,
          checkedAt: new Date(),
        },
      });
    } else {
      // Provider IDs are globally unique. A conflicting invoice must never
      // overwrite a different checkout or interrupt subscription management.
      const [created] = await tx.testInvoice.createManyAndReturn({
        data: [{ organizationId, checkoutId, ...item }],
        skipDuplicates: true,
        select: { id: true },
      });
      if (!created) {
        logger.warn("Duplicate test invoice identity");
        continue;
      }
      targetId = created.id;
    }
    if (item.providerId) assigned.set(item.providerId, item.invoiceCode);
    if (prior?.state !== item.state) {
      await tx.auditEvent.create({
        data: { organizationId, targetId, action: "invoice." + item.state },
      });
      // The first charge starts the subscription. Only later successful
      // charges are renewals. Never queue messages from raw webhook claims.
      if (
        item.state === "attention" ||
        (item.state === "pending" && item.periodStart > new Date()) ||
        (item.state === "paid" &&
          (row.checkout.providerId || row.checkout.replacesId) &&
          item.providerId !== row.checkout.providerId)
      )
        await tx.testInvoiceDispatch.createMany({
          data: [{ organizationId, invoiceId: targetId, state: item.state }],
          skipDuplicates: true,
        });
    }
  }
}

async function scope(tx: Tx, actor: Actor, env: Environment) {
  const id = actor.activeOrganizationId;
  if (!id || !testKey(env)) throw denied();
  const member = await readWorkspace(tx, actor, id, true);
  if (member.removedAt) throw denied();
  return id;
}
const include = {
  renewal: {
    select: {
      checkout: {
        select: {
          tier: true,
          cadence: true,
          reference: true,
          amountMinor: true,
          currency: true,
        },
      },
    },
  },
} as const;

function summary(
  row: TestInvoice & {
    renewal: {
      checkout: Pick<
        TestCheckout,
        "tier" | "cadence" | "reference" | "amountMinor" | "currency"
      >;
    };
  },
) {
  return testInvoice.parse({
    ...row.renewal.checkout,
    id: row.id,
    state: row.state,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    paidAt: row.paidAt?.toISOString() ?? null,
    checkedAt: row.checkedAt.toISOString(),
  });
}

export async function listInvoices(
  tx: Tx,
  actor: Actor,
  env: Environment,
  input: unknown,
) {
  const organizationId = await scope(tx, actor, env);
  const { after } = z.strictObject({ after: z.uuid().optional() }).parse(input);
  const cursor = after
    ? await tx.testInvoice.findFirst({
        where: { id: after, organizationId },
        select: { periodStart: true, id: true },
      })
    : null;
  if (after && !cursor) throw denied();
  const rows = await tx.testInvoice.findMany({
    where: {
      organizationId,
      ...(cursor
        ? {
            OR: [
              { periodStart: { lt: cursor.periodStart } },
              { periodStart: cursor.periodStart, id: { lt: cursor.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ periodStart: "desc" }, { id: "desc" }],
    take: 11,
    include,
  });
  return testInvoicePage.parse({
    items: rows.slice(0, 10).map(summary),
    next: rows.length > 10 ? rows[9]?.id : null,
  });
}

export async function invoiceReceipt(
  tx: Tx,
  actor: Actor,
  env: Environment,
  id: string,
) {
  const organizationId = await scope(tx, actor, env);
  const row = await tx.testInvoice.findFirst({
    where: { id, organizationId, state: "paid" },
    include,
  });
  if (!row) throw denied();
  const receipt = testReceipt.parse(summary(row));
  await audit(tx, actor.user.id, organizationId, "invoice.receipt", id);
  return receipt;
}
