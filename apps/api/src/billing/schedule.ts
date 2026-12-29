import { z } from "zod";
import type { Environment } from "../config.js";
import type {
  PrismaClient,
  TestCheckout,
  TestRenewal,
} from "../generated/prisma/client.js";
import { principal, workspace } from "../identity/tenancy.js";
import { IdentityError } from "../identity/errors.js";
import { customer, paystackRequest, transactionId } from "./paystack.js";
import { checkInvoices } from "./paystack-invoices.js";
import {
  readSubscription,
  checkTestPlan,
  subscriptionCode,
} from "./paystack-subscriptions.js";
import { stoppedSource } from "./renewal-period.js";
import { logger } from "../logger.js";

type Change = TestCheckout & { renewal: TestRenewal | null };
type Source = NonNullable<Awaited<ReturnType<typeof stoppedSource>>>;

async function authorize(db: PrismaClient, row: Change, source: Source) {
  if (!row.startsAt) return false;
  const startsAt = row.startsAt;
  try {
    return await db.$transaction(async (tx) => {
      const actor = await principal(tx, row.sessionId);
      if (actor.activeOrganizationId !== row.organizationId) return false;
      const member = await workspace(tx, actor, row.organizationId, true);
      if (member.removedAt || member.id !== row.membershipId) return false;
      const current = await stoppedSource(
        tx,
        row.organizationId,
        source.id,
        startsAt,
        row.id,
      );
      if (
        !current ||
        current.renewal.version !== source.renewal.version ||
        current.renewal.subscriptionCode !== source.renewal.subscriptionCode
      )
        return false;
      // Commit intent before the only POST. After a crash all leases are read-only.
      const claim = await tx.testCheckout.updateMany({
        where: {
          id: row.id,
          organizationId: row.organizationId,
          state: "queued",
          version: row.version + 1,
          expiresAt: { gt: new Date() },
        },
        data: { state: "initializing" },
      });
      return claim.count === 1;
    });
  } catch (error) {
    if (error instanceof IdentityError) return false;
    throw error;
  }
}

async function subscriptions(env: Environment, id: string) {
  const response = await paystackRequest(
    env,
    "subscription?customer=" + transactionId.parse(id) + "&perPage=20",
  );
  return z
    .object({
      status: z.literal(true),
      data: z
        .array(
          z.object({
            domain: z.literal("test"),
            customer: z.object({ id: z.literal(id), email: z.string() }),
            plan: z.object({ plan_code: z.string() }),
            status: z.string(),
            subscription_code: subscriptionCode,
            next_payment_date: z.iso.datetime({ offset: true }).nullish(),
            createdAt: z.iso.datetime({ offset: true }).optional(),
          }),
        )
        .max(19),
    })
    .parse(response).data;
}

async function schedule(db: PrismaClient, env: Environment, row: Change) {
  const { renewal, startsAt, replacesId, organizationId } = row;
  if (!renewal || !startsAt || !replacesId) throw Error("Missing replacement");
  const initial = row.state === "queued";
  const source = await db.testCheckout.findFirst({
    where: { id: replacesId, organizationId },
    include: {
      renewal: {
        include: { invoices: { orderBy: { periodStart: "desc" }, take: 3 } },
      },
    },
  });
  if (
    !source?.renewal?.customerId ||
    !source.renewal.subscriptionCode ||
    customer(source) !== customer(row)
  )
    throw Error("Missing source");
  const { customerId } = source.renewal;
  const list = await subscriptions(env, customerId);
  const elapsed = startsAt.getTime() <= Date.now();
  const matching = list.filter((s) => {
    if (
      s.customer.email !== customer(row) ||
      s.plan.plan_code !== renewal.planCode
    )
      return false;
    if (initial || !elapsed)
      return (
        !!s.next_payment_date &&
        Date.parse(s.next_payment_date) === startsAt.getTime()
      );
    // After collection the next debit moves forward. Only consider records
    // created during this request, allowing for provider second precision.
    if (!s.createdAt) return false;
    const created = Date.parse(s.createdAt);
    return (
      created >= Math.floor(row.createdAt.getTime() / 1000) * 1000 &&
      created <= row.expiresAt.getTime() &&
      created < startsAt.getTime()
    );
  });
  let code: string;
  if (initial) {
    const prior = await readSubscription(env, {
      ...source.renewal,
      checkout: source,
    });
    const current = source.renewal.invoices.find((i) => i.state === "paid");
    const paid = prior?.invoices.find(
      (i) => i.invoice_code === current?.invoiceCode,
    );
    if (
      !current ||
      !prior?.authorization ||
      prior.state !== "nonRenewing" ||
      prior.boundary?.getTime() !== startsAt.getTime() ||
      paid?.status !== "success" ||
      !paid.paid ||
      paid.period_start.getTime() !== current.periodStart.getTime() ||
      paid.period_end.getTime() !== current.periodEnd.getTime() ||
      (paid.transaction && paid.transaction !== current.providerId) ||
      matching.length ||
      !list.some((s) => s.subscription_code === prior.code) ||
      list.some(
        (s) =>
          !["non-renewing", "completed", "complete", "cancelled"].includes(
            s.status,
          ),
      ) ||
      (row.tier !== "starter" && row.tier !== "professional") ||
      env.PAYSTACK_TEST_PLANS?.[`${row.tier}_${row.cadence}`] !==
        renewal.planCode ||
      !(await checkTestPlan(env, row, renewal.planCode)) ||
      !(await authorize(db, row, { ...source, renewal: source.renewal }))
    )
      return null;
    const created = await paystackRequest(env, "subscription", {
      customer: customer(row),
      plan: renewal.planCode,
      authorization: prior.authorization,
      start_date: startsAt.toISOString(),
    });
    code = z
      .object({
        status: z.literal(true),
        data: z.object({ subscription_code: subscriptionCode }),
      })
      .parse(created).data.subscription_code;
  } else {
    if (matching.length !== 1 || !matching[0])
      throw Error("Unconfirmed switch");
    code = matching[0].subscription_code;
  }
  const candidate = {
    ...renewal,
    checkout: row,
    customerId,
    subscriptionCode: code,
  };
  const remote = await readSubscription(env, candidate);
  if (!remote || remote.code === source.renewal.subscriptionCode)
    throw Error("Unconfirmed schedule");
  if (remote.boundary?.getTime() !== startsAt.getTime()) {
    if (initial || !elapsed) throw Error("Unexpected payment date");
    // A creation timestamp alone cannot establish which checkout was paid.
    // Verify the matching first invoice against the separate transaction API.
    // The adapter rejects earlier periods except a fully matched 28th.
    const first = remote.invoices.filter(
      (invoice) => invoice.period_start <= startsAt,
    );
    if (first.length !== 1) throw Error("Unconfirmed first invoice");
    const { updates } = await checkInvoices(env, candidate, first, new Map());
    const payment = updates[0];
    if (
      payment?.state !== "paid" ||
      !payment.providerId ||
      !payment.paidAt ||
      payment.paidAt < startsAt ||
      payment.paidAt > new Date() ||
      (await db.testInvoice.findUnique({
        where: { providerId: payment.providerId },
        select: { id: true },
      }))
    )
      throw Error("Unconfirmed first payment");
  }
  if (
    await db.testRenewal.findUnique({
      where: { subscriptionCode: code },
      select: { checkoutId: true },
    })
  )
    throw Error("Subscription already linked");
  return { remote, customerId };
}

export async function processChange(
  db: PrismaClient,
  env: Environment,
  row: Change,
) {
  const { id, version, organizationId } = row;
  if (
    !row.renewal ||
    row.renewal.subscriptionCode ||
    !["queued", "initializing", "review"].includes(row.state)
  )
    return;
  const claim = await db.testCheckout.updateMany({
    where: { id, version, nextCheck: { lte: new Date() } },
    data: {
      version: { increment: 1 },
      attempts: { increment: 1 },
      nextCheck: new Date(Date.now() + 90000),
    },
  });
  if (!claim.count) return;
  let result: Awaited<ReturnType<typeof schedule>>;
  try {
    result = await schedule(db, env, row);
  } catch {
    logger.warn("Test subscription change needs verification");
    // Retry a failed preflight only while no intent has been sent.
    const current = await db.testCheckout.findUniqueOrThrow({ where: { id } });
    if (
      current.state === "queued" &&
      (current.expiresAt <= new Date() || row.attempts >= 4)
    )
      result = null;
    else {
      // Collection can post several minutes late. Keep these reads anchored
      // to the original switch so manual checks cannot restart the window.
      const start = row.startsAt?.getTime();
      const now = Date.now();
      const nextCheck =
        row.attempts < 5
          ? new Date(now + 15000 * 2 ** row.attempts)
          : start !== undefined
            ? ([1, 5, 15]
                .map((minutes) => new Date(start + minutes * 60000))
                .find((date) => date.getTime() > now) ?? null)
            : null;
      await db.testCheckout.updateMany({
        where: { id, version: version + 1 },
        data: {
          state: current.state === "queued" ? "queued" : "review",
          nextCheck,
        },
      });
      return;
    }
  }
  await db.$transaction(async (tx) => {
    const changed = await tx.testCheckout.updateMany({
      where: { id, organizationId, version: version + 1 },
      data: { state: result ? "pending" : "cancelled", nextCheck: null },
    });
    if (!changed.count) return;
    await tx.testRenewal.update({
      where: { checkoutId: id },
      data: result
        ? {
            state: result.remote.state,
            subscriptionCode: result.remote.code,
            customerId: result.customerId,
            checkedAt: new Date(),
            dueAt: new Date(),
            nextPaymentAt: result.remote.nextPaymentAt,
          }
        : { state: "unstarted" },
    });
    await tx.auditEvent.create({
      data: {
        organizationId,
        targetId: id,
        action: result ? "renewal.scheduled" : "renewal.changeCancelled",
      },
    });
  });
}
