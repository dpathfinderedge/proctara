import { z } from "zod";
import type { Environment } from "../config.js";
import type {
  TestCheckout,
  TestRenewal,
  TestInvoiceState,
} from "../generated/prisma/client.js";
import { customer, paystackRequest, transactionId } from "./paystack.js";
import { logger } from "../logger.js";

type Renewal = TestRenewal & { checkout: TestCheckout };
const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value));
const foreignKey = z
  .union([
    transactionId,
    z.object({ id: transactionId.optional() }).transform((obj) => obj.id),
  ])
  .nullish();
const invoice = z.object({
  id: transactionId.optional(),
  domain: z.literal("test"),
  invoice_code: z.string().regex(/^INV_[a-zA-Z0-9_-]{4,100}$/),
  customer: foreignKey,
  subscription: foreignKey,
  transaction: foreignKey,
  amount: z.int(),
  currency: z.string().optional(),
  period_start: instant,
  period_end: instant,
  paid: z.union([z.boolean(), z.literal(1), z.literal(0)]),
  status: z.string().max(32),
});
type Source = z.infer<typeof invoice>;
export type InvoiceUpdate = {
  invoiceCode: string;
  periodStart: Date;
  periodEnd: Date;
  state: TestInvoiceState;
  providerId: string | null;
  paidAt: Date | null;
};

// Paystack can label a scheduled month-end debit with the 28th. Keep the
// provider's dates on the receipt and the requested switch on the checkout.
export function monthEndPeriod(
  startsAt: Date,
  cadence: TestCheckout["cadence"],
) {
  if (
    startsAt.getUTCDate() <= 28 ||
    startsAt.getUTCSeconds() ||
    startsAt.getUTCMilliseconds()
  )
    return null;
  const periodStart = new Date(startsAt);
  periodStart.setUTCDate(28);
  const next = new Date(periodStart);
  next.setUTCMonth(next.getUTCMonth() + (cadence === "annual" ? 12 : 1));
  return { periodStart, periodEnd: new Date(next.getTime() - 1000) };
}

function matchesPeriod(entry: Source, row: Renewal, subscriptionId: string) {
  const { startsAt, cadence } = row.checkout;
  if (!startsAt || entry.period_start >= startsAt) return true;
  const period = monthEndPeriod(startsAt, cadence);
  return (
    !!period &&
    entry.subscription === subscriptionId &&
    !!row.customerId &&
    entry.customer === row.customerId &&
    entry.period_start.getTime() === period.periodStart.getTime() &&
    entry.period_end.getTime() === period.periodEnd.getTime()
  );
}

// The subscription detail includes historical invoice records and a separate
// latest record. Only the latter consistently contains the transaction link.
export function invoiceSources(value: unknown, row: Renewal) {
  const payload = z
    .object({
      id: transactionId,
      invoices_history: z.array(z.unknown()).max(3).nullish(),
      most_recent_invoice: z.unknown().optional(),
    })
    .safeParse(value);
  if (!payload.success) return [];
  const data = payload.data;
  const entries = new Map<string, Source>();
  for (const raw of [
    ...(data.invoices_history ?? []),
    data.most_recent_invoice,
  ]) {
    if (!raw) continue;
    const parsed = invoice.safeParse(raw);
    if (!parsed.success) {
      logger.warn("Invalid test invoice");
      continue;
    }
    const entry = parsed.data;
    if (
      !matchesPeriod(entry, row, data.id) ||
      entry.amount !== row.checkout.amountMinor ||
      (entry.currency !== undefined &&
        entry.currency !== row.checkout.currency) ||
      (entry.subscription && entry.subscription !== data.id) ||
      (entry.customer && entry.customer !== row.customerId) ||
      entry.period_end <= entry.period_start
    ) {
      logger.warn("Mismatched test invoice");
      continue;
    }
    entries.set(entry.invoice_code, entry);
  }
  return [...entries.values()];
}

async function checkInvoice(
  env: Environment,
  row: Renewal,
  item: Source,
  knownId?: string | null,
): Promise<InvoiceUpdate> {
  const base: InvoiceUpdate = {
    invoiceCode: item.invoice_code,
    periodStart: item.period_start,
    periodEnd: item.period_end,
    paidAt: null,
    providerId: null,
    state: "unverified",
  };
  if (["attention", "failed"].includes(item.status))
    return { ...base, state: "attention" };
  if (["pending", "open", "upcoming"].includes(item.status) && !item.paid)
    return { ...base, state: "pending" };
  const id = item.transaction ?? knownId;
  if (!id || !transactionId.safeParse(id).success || !row.customerId)
    return base;
  const { checkout, planCode } = row;
  const response = await paystackRequest(env, "transaction/" + id);
  const result = z
    .object({
      status: z.literal(true),
      data: z.object({
        id: z.literal(id),
        domain: z.literal("test"),
        amount: z.literal(checkout.amountMinor),
        currency: z.literal(checkout.currency),
        status: z.enum(["success", "reversed"]),
        reference: z.string().regex(/^[A-Za-z0-9_.=-]{1,160}$/),
        customer: z.object({
          id: z.literal(row.customerId),
          email: z.literal(customer(checkout)),
        }),
        plan: z.union([
          z.literal(planCode),
          z.object({ plan_code: z.literal(planCode) }),
        ]),
        paid_at: instant.nullish(),
      }),
    })
    .safeParse(response);
  if (!result.success) return base;
  const payment = result.data.data;
  if (
    (payment.reference === checkout.reference) !==
    (id === checkout.providerId)
  )
    return base;
  if (
    payment.status === "reversed" ||
    (id === checkout.providerId && checkout.state === "reversed")
  )
    return { ...base, state: "reversed", providerId: id };
  if (item.status !== "success" || !item.paid || !payment.paid_at) return base;
  if (
    checkout.startsAt &&
    (payment.paid_at < checkout.startsAt ||
      (item.period_start < checkout.startsAt &&
        (payment.paid_at > new Date() || payment.paid_at > item.period_end)))
  )
    return base;
  return { ...base, state: "paid", providerId: id, paidAt: payment.paid_at };
}

export function missingRecoveryLink(
  previous: TestInvoiceState | undefined,
  next: TestInvoiceState,
  transaction: string | null | undefined,
) {
  return previous === "attention" && next === "unverified" && !transaction;
}

export async function checkInvoices(
  env: Environment,
  row: Renewal,
  items: Source[],
  known: Map<string, { providerId: string | null; state: TestInvoiceState }>,
) {
  // Three invoices maximum per configured sandbox plan. A transient failure
  // must not prevent confirmation of a stop or update other invoices twice.
  let retry = false;
  let awaitingLink = false;
  const updates = await Promise.all(
    items.map(async (item) => {
      try {
        const prior = known.get(item.invoice_code);
        const update = await checkInvoice(env, row, item, prior?.providerId);
        // A missing link can be provider lag. A linked transaction that fails
        // verification must still be flagged, including an amount mismatch.
        if (
          missingRecoveryLink(
            prior?.state,
            update.state,
            item.transaction ?? prior?.providerId,
          )
        ) {
          awaitingLink = true;
          return null;
        }
        return update;
      } catch {
        retry = true;
        logger.warn("Test invoice lookup unavailable");
        return null;
      }
    }),
  );
  return {
    updates: updates.filter((item) => item !== null),
    retry,
    awaitingLink,
  };
}
