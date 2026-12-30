import { checkInvoices, monthEndPeriod } from "./paystack-invoices.js";
import { invoiceCanChange, recordInvoices } from "./test-invoices.js";
import type { Environment } from "../config.js";
import type {
  PrismaClient,
  TestCheckout,
  TestRenewal,
} from "../generated/prisma/client.js";
import { principal, workspace } from "../identity/tenancy.js";
import { IdentityError } from "../identity/errors.js";
import { logger } from "../logger.js";
import {
  disableSubscription,
  readSubscription,
} from "./paystack-subscriptions.js";

type Signal = { kind: string; providerId: string };
type Job = TestRenewal & { checkout: TestCheckout & { events: Signal[] } };
const pollInterval = 60 * 60 * 1000;
const quickRetries = 4;

async function authorizeStop(db: PrismaClient, row: Job, sessionId: string) {
  try {
    return await db.$transaction(async (tx) => {
      const actor = await principal(tx, sessionId);
      if (actor.activeOrganizationId !== row.organizationId) return false;
      const member = await workspace(tx, actor, row.organizationId, true);
      if (member.removedAt) return false;
      // Record intent before the call. After a timeout, retry only the provider read.
      const claim = await tx.testRenewal.updateMany({
        where: {
          checkoutId: row.checkoutId,
          version: row.version + 1,
          stopSessionId: sessionId,
          stopSentAt: null,
        },
        data: { stopSentAt: new Date() },
      });
      return claim.count === 1;
    });
  } catch (error) {
    if (error instanceof IdentityError) return false;
    throw error;
  }
}

async function lookup(db: PrismaClient, env: Environment, row: Job) {
  let remote = await readSubscription(env, row);
  let stopping = !!row.stopSessionId;
  if (remote?.renewable && row.stopSessionId && !row.stopSentAt) {
    if (!remote.token) throw Error("Missing provider token");
    stopping = await authorizeStop(db, row, row.stopSessionId);
    if (stopping) {
      await disableSubscription(env, remote.code, remote.token);
      remote = await readSubscription(env, row);
    }
  }
  // A delayed read may still show active. Give the provider time to settle
  // before allowing an administrator to request another stop.
  if (row.stopSentAt && Date.now() - row.stopSentAt.getTime() >= 120000)
    stopping = false;
  return { remote, stopping };
}

async function processRenewal(db: PrismaClient, env: Environment, row: Job) {
  const { checkoutId, organizationId, version } = row;
  const claim = await db.testRenewal.updateMany({
    where: { checkoutId, version, dueAt: { lte: new Date() } },
    data: { version: { increment: 1 }, dueAt: new Date(Date.now() + 60000) },
  });
  if (!claim.count) return;
  const where = { checkoutId, version: version + 1 };
  let result;
  try {
    result = await lookup(db, env, row);
  } catch {
    logger.warn("Paystack test subscription lookup or stop unavailable");
    const delay = Math.min(3600000, 15000 * 2 ** Math.min(8, row.failures));
    await db.testRenewal.updateMany({
      where,
      data: { failures: { increment: 1 }, dueAt: new Date(Date.now() + delay) },
    });
    return;
  }
  const { remote, stopping } = result;
  // Late invoice events can still settle after cancellation. Never reopen
  // a terminal subscription because of an older provider snapshot.
  const closed = row.state === "cancelled" || row.state === "completed";
  const state = closed ? row.state : (remote?.state ?? "review");
  const sources = remote?.invoices ?? [];
  const known = sources.length
    ? await db.testInvoice.findMany({
        where: {
          organizationId,
          checkoutId,
          invoiceCode: { in: sources.map((item) => item.invoice_code) },
        },
        select: { invoiceCode: true, providerId: true, state: true },
      })
    : [];
  const invoices = await checkInvoices(
    env,
    row,
    sources,
    new Map(known.map((i) => [i.invoiceCode, i])),
  );
  const stopSessionId =
    stopping && remote?.renewable ? row.stopSessionId : null;
  const nextPaymentAt = closed ? null : (remote?.nextPaymentAt ?? null);
  const terminal = state === "cancelled" || state === "completed";
  // A provider may send the final notification before the read API settles.
  const unsettled =
    terminal &&
    row.failures < quickRetries &&
    invoices.updates.some(
      (i) =>
        (i.state === "pending" || i.state === "unverified") &&
        invoiceCanChange(
          known.find((k) => k.invoiceCode === i.invoiceCode)?.state,
          i.state,
        ),
    );
  // A webhook can outrun the subscription API. Give a missing payment or
  // invoice four quick follow-up reads, even if the subscription has ended.
  // An already settled invoice must not regress on an older provider read.
  const awaitingSignal =
    row.failures < quickRetries &&
    row.checkout.events.some(({ kind, providerId }) => {
      if (kind === "subscription.disable") return !terminal;
      if (kind === "subscription.not_renew")
        return !terminal && state !== "nonRenewing";
      if (kind === "renewal.charge")
        return ![...known, ...invoices.updates].some(
          (i) => i.providerId === providerId,
        );
      const code =
        sources.find((item) => item.id === providerId)?.invoice_code ??
        providerId;
      const previous = known.find((i) => i.invoiceCode === code)?.state;
      const current = invoices.updates.find(
        (i) => i.invoiceCode === code,
      )?.state;
      const observed =
        current && invoiceCanChange(previous, current) ? current : previous;
      if (!observed) return true;
      return (
        kind !== "invoice.create" &&
        (observed === "pending" || observed === "unverified")
      );
    });
  // The scheduled debit may pass before Paystack posts the invoice. Bound
  // quick reads to the first hour so a stale date cannot restart the burst.
  const now = Date.now();
  // A failed collection leaves the subscription eligible for the next
  // scheduled payment. Only Paystack initiates that debit.
  const scheduled =
    (state === "active" || state === "attention") && !stopSessionId
      ? nextPaymentAt?.getTime()
      : undefined;
  const awaitingCollection =
    scheduled !== undefined &&
    scheduled <= now &&
    scheduled > now - pollInterval &&
    row.failures < quickRetries;
  const retry =
    invoices.retry ||
    (invoices.awaitingLink && row.failures < quickRetries) ||
    unsettled ||
    awaitingSignal ||
    awaitingCollection;
  const delay = retry
    ? Math.min(pollInterval, 60000 * 2 ** Math.min(6, row.failures))
    : stopSessionId
      ? 15000
      : pollInterval;
  const dueAt =
    terminal && !retry
      ? null
      : new Date(
          scheduled !== undefined && scheduled > now
            ? Math.min(scheduled, now + delay)
            : now + delay,
        );
  await db.$transaction(async (tx) => {
    const updated = await tx.testRenewal.updateMany({
      where,
      data: {
        version: { increment: 1 },
        subscriptionCode: remote?.code ?? row.subscriptionCode,
        state,
        checkedAt: new Date(),
        nextPaymentAt,
        // Hourly polling must not restart the same incomplete recovery burst.
        failures: retry
          ? { increment: 1 }
          : invoices.awaitingLink
            ? quickRetries
            : 0,
        dueAt,
        stopSessionId,
        ...(!stopSessionId ? { stopSentAt: null } : {}),
      },
    });
    if (!updated.count) return;
    await recordInvoices(tx, row, invoices.updates);
    if (row.checkout.startsAt) {
      const adjusted = monthEndPeriod(
        row.checkout.startsAt,
        row.checkout.cadence,
      );
      const first = await tx.testInvoice.findFirst({
        where: {
          organizationId,
          checkoutId,
          OR: [
            { periodStart: row.checkout.startsAt },
            ...(adjusted ? [adjusted] : []),
          ],
          state: { in: ["paid", "reversed", "attention"] },
        },
        select: { state: true },
        orderBy: { checkedAt: "desc" },
      });
      const payment =
        first?.state === "paid"
          ? "confirmed"
          : first?.state === "reversed"
            ? "reversed"
            : first?.state === "attention"
              ? "failed"
              : terminal || state === "nonRenewing"
                ? "cancelled"
                : null;
      if (payment && row.checkout.state !== payment) {
        const settled = await tx.testCheckout.updateMany({
          where: { id: checkoutId, organizationId, state: row.checkout.state },
          data: { state: payment },
        });
        if (settled.count)
          await tx.auditEvent.create({
            data: {
              organizationId,
              targetId: checkoutId,
              action: "checkout." + payment,
            },
          });
      }
    }
    if (
      row.state !== state ||
      row.nextPaymentAt?.getTime() !== nextPaymentAt?.getTime()
    )
      await tx.auditEvent.create({
        data: {
          organizationId,
          action: "renewal." + state,
          targetId: checkoutId,
        },
      });
    if (row.stopSessionId && !stopSessionId && remote?.renewable)
      await tx.auditEvent.create({
        data: {
          organizationId,
          action: "renewal.stopUnconfirmed",
          targetId: checkoutId,
        },
      });
  });
}
export async function reconcileRenewals(db: PrismaClient, env: Environment) {
  const due = await db.testRenewal.findMany({
    where: {
      dueAt: { lte: new Date() },
      customerId: { not: null },
    },
    // Only the three-invoice test plans are supported. Look at recent
    // signals so old inconsistencies cannot restart a completed retry window.
    include: {
      checkout: {
        include: {
          events: {
            where: {
              receivedAt: { gte: new Date(Date.now() - pollInterval) },
              kind: {
                in: [
                  "invoice.create",
                  "invoice.update",
                  "invoice.payment_failed",
                  "renewal.charge",
                  "subscription.disable",
                  "subscription.not_renew",
                ],
              },
            },
            select: { kind: true, providerId: true },
            orderBy: [
              { receivedAt: "desc" },
              { kind: "asc" },
              { providerId: "asc" },
            ],
            take: 16,
          },
        },
      },
    },
    orderBy: { dueAt: "asc" },
    take: 10,
  });
  for (const row of due) await processRenewal(db, env, row);
}
