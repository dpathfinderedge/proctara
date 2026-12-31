import {
  directoryPageSize,
  paymentListQuery,
  paymentStates,
  platformPaymentList,
} from "@proctara/contracts";
import { z } from "zod";
import type { Environment } from "../config.js";
import type { Prisma } from "../generated/prisma/client.js";
import { denied } from "../identity/errors.js";
import { verifyOperator } from "../identity/platform.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { paymentFields, recordedPayment } from "./payments.js";

type Filters = z.infer<typeof paymentListQuery>;
const organization = { select: { id: true, name: true } };
const checkoutFields = {
  reference: true,
  tier: true,
  cadence: true,
  currency: true,
  amountMinor: true,
  membership: { select: { organization } },
} satisfies Prisma.TestCheckoutSelect;

function search(input: string) {
  const id = z.uuid().safeParse(input);
  const workspace: Prisma.OrganizationWhereInput = id.success
    ? { id: id.data.toLowerCase() }
    : {
        name: {
          contains: input.replace(/[\\%_]/g, "\\$&"),
          mode: "insensitive",
        },
      };
  return { workspace, uuid: id.success ? id.data.toLowerCase() : null };
}

function page(filters: Filters) {
  return {
    take: directoryPageSize,
    skip: (Number(filters.page ?? 1) - 1) * directoryPageSize,
  };
}

async function settled(tx: Tx, filters: Filters) {
  const { q } = filters;
  const { workspace, uuid } = search(q ?? "");
  const where: Prisma.SubscriptionPaymentWhereInput = q
    ? {
        OR: [
          { change: { organization: workspace } },
          { providerId: q },
          ...(uuid ? [{ receiptId: uuid }] : []),
        ],
      }
    : {};
  const rows = await tx.subscriptionPayment.findMany({
    where,
    ...page(filters),
    orderBy: [{ paidAt: "desc" }, { receiptId: "desc" }],
    select: {
      ...paymentFields,
      providerId: true,
      change: { select: { ...paymentFields.change.select, organization } },
    },
  });
  return {
    total: await tx.subscriptionPayment.count({ where }),
    items: rows.map((row) => ({
      kind: "settled",
      state: "settled",
      workspace: row.change.organization,
      transaction: row.providerId,
      ...recordedPayment(row),
    })),
  };
}

async function checkouts(tx: Tx, filters: Filters) {
  const { q, state } = filters;
  const { workspace } = search(q ?? "");
  const where: Prisma.TestCheckoutWhereInput = {
    ...(state && state !== "all"
      ? { state: paymentStates.checkouts.parse(state) }
      : {}),
    ...(q
      ? {
          OR: [
            { membership: { organization: workspace } },
            { reference: q.toLowerCase() },
            { providerId: q },
          ],
        }
      : {}),
  };
  const rows = await tx.testCheckout.findMany({
    where,
    ...page(filters),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      ...checkoutFields,
      state: true,
      providerId: true,
      createdAt: true,
      updatedAt: true,
      nextCheck: true,
      renewal: { select: { state: true } },
    },
  });
  return {
    total: await tx.testCheckout.count({ where }),
    items: rows.map((row) => ({
      kind: "checkouts",
      workspace: row.membership.organization,
      transaction: row.providerId,
      reference: row.reference,
      tier: row.tier,
      cadence: row.cadence,
      state: row.state,
      amountMinor: row.amountMinor,
      currency: row.currency,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      nextCheck: row.nextCheck?.toISOString() ?? null,
      renewal: row.renewal?.state ?? null,
    })),
  };
}

async function invoices(tx: Tx, filters: Filters) {
  const { q, state } = filters;
  const { workspace, uuid } = search(q ?? "");
  const where: Prisma.TestInvoiceWhereInput = {
    ...(state && state !== "all"
      ? { state: paymentStates.invoices.parse(state) }
      : {}),
    ...(q
      ? {
          OR: [
            {
              renewal: {
                checkout: { membership: { organization: workspace } },
              },
            },
            { renewal: { checkout: { reference: q.toLowerCase() } } },
            { providerId: q },
            ...(uuid ? [{ id: uuid }] : []),
          ],
        }
      : {}),
  };
  const rows = await tx.testInvoice.findMany({
    where,
    ...page(filters),
    orderBy: [{ periodStart: "desc" }, { id: "desc" }],
    select: {
      id: true,
      providerId: true,
      state: true,
      periodStart: true,
      periodEnd: true,
      paidAt: true,
      checkedAt: true,
      renewal: {
        select: { dueAt: true, checkout: { select: checkoutFields } },
      },
    },
  });
  return {
    total: await tx.testInvoice.count({ where }),
    items: rows.map((row) => {
      const checkout = row.renewal.checkout;
      return {
        kind: "invoices",
        workspace: checkout.membership.organization,
        transaction: row.providerId,
        reference: checkout.reference,
        tier: checkout.tier,
        cadence: checkout.cadence,
        amountMinor: checkout.amountMinor,
        currency: checkout.currency,
        id: row.id,
        state: row.state,
        periodStart: row.periodStart.toISOString(),
        periodEnd: row.periodEnd.toISOString(),
        paidAt: row.paidAt?.toISOString() ?? null,
        checkedAt: row.checkedAt.toISOString(),
        nextCheck: row.renewal.dueAt?.toISOString() ?? null,
      };
    }),
  };
}

// Reconciliation is read-only here. No provider requests or retries on page views.
export async function paymentDirectory(
  tx: Tx,
  actor: Actor,
  input: unknown,
  environment: Environment["APP_ENV"],
) {
  await verifyOperator(tx, actor);
  const filters = paymentListQuery.parse(input);
  const source = filters.source ?? "settled";
  const sandboxAvailable =
    environment === "test" || environment === "development";
  if (source !== "settled" && !sandboxAvailable) throw denied();
  const asOf = new Date().toISOString();
  const records = await { settled, checkouts, invoices }[source](tx, filters);
  const result = platformPaymentList.parse({
    asOf,
    sandboxAvailable,
    ...records,
  });
  await audit(tx, actor.user.id, null, "platform.payments.listed", source);
  return result;
}
