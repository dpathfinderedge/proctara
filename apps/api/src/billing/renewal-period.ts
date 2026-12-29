import type {
  Prisma,
  TestInvoice,
  TestRenewalState,
} from "../generated/prisma/client.js";
import type { Tx } from "../identity/tenancy.js";
import type { TestCheckout, TestRenewal } from "../generated/prisma/client.js";

export function graceDeadline(paidEnd: Date) {
  return new Date(paidEnd.getTime() + 72 * 60 * 60 * 1000);
}
const second = 1000;
type Invoice = Pick<
  TestInvoice,
  "state" | "periodStart" | "periodEnd" | "paidAt" | "providerId"
>;

// Paystack's test invoices can end at the last whole second of a minute
// (11:02:59 before 11:03:00). Keep the last second in the paid term.
function boundary(end: Date) {
  return end.getUTCSeconds() === 59 && end.getUTCMilliseconds() === 0
    ? new Date(end.getTime() + second)
    : end;
}

// Only a settled interval or its immediately following failed renewal can
// establish coverage. A late notification must never restart the grace clock.
export function renewalPeriod(
  state: TestRenewalState,
  invoices: Invoice[],
  at: Date,
  startsAt?: Date | null,
) {
  if (startsAt && at < startsAt) return null;
  const paid = invoices
    .filter(
      (i) =>
        i.state === "paid" &&
        i.paidAt &&
        i.paidAt <= at &&
        i.providerId &&
        i.periodStart <= at,
    )
    .sort((a, b) => b.periodEnd.getTime() - a.periodEnd.getTime())[0];
  if (!paid) return null;
  const end = boundary(paid.periodEnd);
  if (at < end) {
    const cancelling =
      state === "nonRenewing" || state === "cancelled" || state === "completed";
    return {
      state: cancelling ? ("cancelling" as const) : ("active" as const),
      periodEnd: end,
    };
  }
  const failed = invoices.some(
    (i) => i.state === "attention" && i.periodStart.getTime() === end.getTime(),
  );
  const graceEnd = graceDeadline(end);
  if (failed && at < graceEnd)
    return { state: "pastDue" as const, periodEnd: graceEnd };
  return { state: "expired" as const, periodEnd: null };
}

// Keep the admission predicate independent of the ten rows displayed in
// Billing. A stopped mandate does not revoke its already paid invoices.
export function blockingRenewal(at: Date): Prisma.TestRenewalWhereInput {
  const startOfSecond = new Date(at.getTime() - at.getUTCMilliseconds());
  const paidThrough: Prisma.TestInvoiceWhereInput = {
    state: "paid",
    OR: [
      { periodEnd: { gt: at } },
      ...(boundary(startOfSecond) > at ? [{ periodEnd: startOfSecond }] : []),
    ],
  };
  return {
    OR: [
      { state: { in: ["waiting", "active", "attention", "review"] } },
      {
        state: { in: ["nonRenewing", "completed", "cancelled"] },
        OR: [
          { invoices: { some: paidThrough } },
          { invoices: { some: { state: "unverified" } } },
          {
            checkout: { state: "confirmed" },
            invoices: { none: { state: { in: ["paid", "reversed"] } } },
          },
        ],
      },
    ],
  };
}

export async function hasOtherRenewal(
  tx: Tx,
  organizationId: string,
  except?: string,
  replacing?: string,
) {
  const existing = await tx.testRenewal.findFirst({
    where: {
      organizationId,
      checkoutId: {
        notIn: [except, replacing].filter((id) => id !== undefined),
      },
      ...blockingRenewal(new Date()),
    },
    select: { checkoutId: true },
  });
  return !!existing;
}

// Keep a buffer for provider round trips. A past start_date must never
// turn a requested future switch into an immediate debit.
export function switchDate(
  row: TestCheckout & {
    renewal: (TestRenewal & { invoices: Invoice[] }) | null;
  },
  now: Date,
) {
  const r = row.renewal;
  if (
    row.state !== "confirmed" ||
    r?.state !== "nonRenewing" ||
    !r.customerId ||
    !r.subscriptionCode ||
    r.stopSessionId ||
    r.invoices.some(
      (i) =>
        i.state === "unverified" ||
        i.state === "pending" ||
        i.periodStart > now,
    )
  )
    return null;
  const term = renewalPeriod(r.state, r.invoices, now, row.startsAt);
  return term?.state === "cancelling" &&
    term.periodEnd.getTime() > now.getTime() + 120000
    ? term.periodEnd
    : null;
}

export async function stoppedSource(
  tx: Tx,
  organizationId: string,
  id: string,
  startsAt: Date,
  except?: string,
) {
  const source = await tx.testCheckout.findFirst({
    where: { organizationId, id },
    include: {
      renewal: {
        include: { invoices: { orderBy: { periodStart: "desc" }, take: 3 } },
      },
    },
  });
  if (
    !source?.renewal ||
    switchDate(source, new Date())?.getTime() !== startsAt.getTime() ||
    (await hasOtherRenewal(tx, organizationId, id, except))
  )
    return null;
  return { ...source, renewal: source.renewal };
}
