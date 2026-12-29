import { dispatchInvoiceNotices } from "./invoice-notices.js";
import { Queue, Worker } from "bullmq";
import { z } from "zod";
import type {
  PrismaClient,
  TestCheckout,
  TestRenewal,
  CheckoutState,
} from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { logger } from "../logger.js";
import { queueOptions } from "../queue.js";
import { principal, workspace } from "../identity/tenancy.js";
import { IdentityError } from "../identity/errors.js";
import { initialize, testKey, verify } from "./paystack.js";
import { checkTestPlan } from "./paystack-subscriptions.js";
import { reconcileRenewals } from "./test-renewals.js";
import { sealCode } from "./checkouts.js";
import { hasOtherRenewal } from "./renewal-period.js";
import { processChange } from "./schedule.js";

async function authorized(db: PrismaClient, row: WorkItem) {
  if (row.expiresAt <= new Date()) return false;
  try {
    return await db.$transaction(async (tx) => {
      const actor = await principal(tx, row.sessionId);
      if (actor.activeOrganizationId !== row.organizationId) return false;
      const member = await workspace(tx, actor, row.organizationId, true);
      return (
        member.id === row.membershipId &&
        !member.removedAt &&
        (!row.renewal ||
          !(await hasOtherRenewal(tx, row.organizationId, row.id)))
      );
    });
  } catch (error) {
    if (error instanceof IdentityError) return false;
    throw error;
  }
}

type WorkItem = TestCheckout & { renewal: TestRenewal | null };
type Outcome = {
  customerId?: string;
  state: CheckoutState;
  providerId?: string;
  sealedCode?: string;
  retry?: boolean;
};

async function reconcile(env: Environment, row: WorkItem): Promise<Outcome> {
  const expired = row.expiresAt <= new Date();
  const payment = await verify(env, row);
  // A confirmed payment can only move to a verified reversal. Never apply
  // an earlier failure, a stale pending result or a mismatched identity.
  if (!payment) {
    logger.warn("Test transaction did not match the checkout");
    return { state: row.state === "confirmed" ? "confirmed" : "review" };
  }
  const { status, providerId } = payment;
  if (status === "reversed") return { state: "reversed", providerId };
  if (status === "success" || row.state === "confirmed")
    return {
      state: "confirmed",
      providerId,
      ...(payment.customerId ? { customerId: payment.customerId } : {}),
    };
  if (status === "failed") return { state: "failed", providerId };
  if (status === "abandoned" && expired)
    return { state: "cancelled", providerId };
  if (["review", "failed", "cancelled"].includes(row.state))
    return { state: row.state };
  return { state: "pending", providerId, retry: true };
}

async function processDue(db: PrismaClient, env: Environment, row: WorkItem) {
  const { id, version, state, organizationId } = row;
  const first = state === "queued";
  const claimed = await db.testCheckout.updateMany({
    where: { id, version, nextCheck: { lte: new Date() } },
    data: {
      version: { increment: 1 },
      attempts: { increment: 1 },
      nextCheck: new Date(Date.now() + 60000),
      ...(first ? { state: "initializing" } : {}),
    },
  });
  if (!claimed.count) return;

  // Never repeat an ambiguous initialization. An expired lease or timeout
  // always recovers through the same reference's read-only verify endpoint.
  let result: Outcome;
  let initializing = false;
  try {
    if (first && !(await authorized(db, row))) result = { state: "cancelled" };
    else if (
      first &&
      row.renewal &&
      !(await checkTestPlan(env, row, row.renewal.planCode))
    )
      result = { state: "failed" };
    else if (first) {
      initializing = true;
      const code = await initialize(env, row);
      result = {
        state: "pending",
        sealedCode: sealCode(env, row.reference, code),
        retry: true,
      };
    } else result = await reconcile(env, row);
  } catch {
    logger.warn("Paystack test request unavailable");
    result = {
      // Only preflight reads can be safely retried before a POST.
      state: initializing || state === "initializing" ? "pending" : state,
      retry: true,
    };
  }

  const exhausted =
    Date.now() - row.createdAt.getTime() >= 86400000 || row.attempts >= 48;
  if (result.retry && exhausted && result.state === "queued")
    result = { state: "failed" };
  if (result.retry && exhausted && result.state === "pending")
    result = { state: "review" };
  const delay = Math.min(3600000, 15000 * 2 ** Math.min(row.attempts, 8));
  const nextCheck =
    result.retry && !exhausted ? new Date(Date.now() + delay) : null;
  const sealedCode =
    result.state === "pending" && row.expiresAt > new Date()
      ? (result.sealedCode ?? row.sealedCode)
      : null;
  await db.$transaction(async (tx) => {
    const changed = await tx.testCheckout.updateMany({
      where: { id, version: version + 1 },
      data: {
        state: result.state,
        sealedCode,
        nextCheck,
        version: { increment: 1 },
        ...(result.providerId ? { providerId: result.providerId } : {}),
      },
    });
    if (changed.count && row.renewal) {
      if (
        result.state === "reversed" &&
        result.providerId &&
        state !== "reversed"
      ) {
        // Invalidate an in-flight subscription read before revoking the
        // original receipt. Subsequent renewal invoices are independent.
        await tx.testRenewal.updateMany({
          where: { checkoutId: id, organizationId },
          data: { version: { increment: 1 } },
        });
        const [revoked] = await tx.testInvoice.updateManyAndReturn({
          where: {
            checkoutId: id,
            organizationId,
            providerId: result.providerId,
            state: "paid",
          },
          data: { state: "reversed", paidAt: null, checkedAt: new Date() },
          select: { id: true },
        });
        if (revoked)
          await tx.auditEvent.create({
            data: {
              organizationId,
              targetId: revoked.id,
              action: "invoice.reversed",
            },
          });
      }
      if (result.state === "confirmed" && result.customerId) {
        await tx.testRenewal.updateMany({
          where: { checkoutId: id, customerId: null },
          data: {
            customerId: result.customerId,
            dueAt: new Date(),
            state: "waiting",
          },
        });
      } else if (["cancelled", "failed", "reversed"].includes(result.state)) {
        await tx.testRenewal.updateMany({
          where: {
            checkoutId: id,
            state: { in: ["waiting", "review"] },
            customerId: null,
          },
          data: { state: "unstarted" },
        });
      } else if (result.state === "review") {
        await tx.testRenewal.updateMany({
          where: { checkoutId: id, state: "waiting" },
          data: { state: "review" },
        });
      }
    }
    if (changed.count && result.state !== state)
      await tx.auditEvent.create({
        data: {
          organizationId,
          action: "checkout." + result.state,
          targetId: id,
        },
      });
  });
}

export async function reconcileCheckouts(db: PrismaClient, env: Environment) {
  if (!testKey(env)) return;
  const due = await db.testCheckout.findMany({
    include: { renewal: true },
    where: { nextCheck: { lte: new Date() } },
    orderBy: { nextCheck: "asc" },
    take: 10,
  });
  for (const row of due) {
    if (row.replacesId) await processChange(db, env, row);
    else await processDue(db, env, row);
  }
  await reconcileRenewals(db, env);
  await dispatchInvoiceNotices(db, env);
}

export async function startCheckoutWorker(db: PrismaClient, env: Environment) {
  if (!testKey(env)) return () => Promise.resolve();
  const options = queueOptions(env);
  const name = "paystack-test-checkouts";
  const queue = new Queue(name, options);
  await queue.upsertJobScheduler(
    "due-payments",
    { every: 5000 },
    {
      name: "reconcile",
      data: {},
      opts: { removeOnComplete: 10, removeOnFail: 50 },
    },
  );
  const worker = new Worker<unknown>(
    name,
    async (job) => {
      if (
        job.name !== "reconcile" ||
        !z.strictObject({}).safeParse(job.data).success
      )
        throw Error("Invalid checkout job");
      await reconcileCheckouts(db, env);
    },
    options,
  );
  worker.on("error", () => logger.error("Checkout worker connection failed"));
  worker.on("failed", () => logger.error("Checkout reconciliation failed"));
  return async () => {
    await worker.close();
    await queue.close();
  };
}
