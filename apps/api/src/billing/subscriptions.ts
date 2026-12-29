import { adminPage, batch } from "./admin-page.js";
import { recordTransition } from "./paid-periods.js";
import { Queue, Worker } from "bullmq";
import { z } from "zod";
import type { Environment } from "../config.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { expiredTerms } from "../identity/entitlements.js";
import { enqueueMail } from "../identity/mail.js";
import { queueOptions } from "../queue.js";
import { logger } from "../logger.js";

export async function expireSubscription(db: PrismaClient, id: string) {
  return db.$transaction(async (tx) => {
    // PostgreSQL rechecks the predicate after waiting for any concurrent
    // renewal. The history trigger and the outbox commit with this write.
    const ended = await tx.organization.updateMany({
      where: {
        id,
        periodEnd: { lte: new Date() },
        subscriptionState: { in: ["active", "trial", "pastDue", "cancelling"] },
      },
      data: expiredTerms,
    });
    if (!ended.count) return false;
    await recordTransition(tx, id, "expired");
    return true;
  });
}

export async function dispatchSubscription(
  db: PrismaClient,
  env: Environment,
  changeId: bigint,
) {
  return db.$transaction(async (tx) => {
    const pending = await tx.subscriptionDispatch.findUnique({
      where: { changeId },
      include: { change: true },
    });
    if (!pending) return;
    const { afterMember, change } = pending;
    const { organizationId } = change;
    // Match the cursor too, so a second worker cannot process a later page
    // using a stale list of members.
    const claim = await tx.subscriptionDispatch.deleteMany({
      where: { changeId, afterMember },
    });
    if (!claim.count) return;
    // Order the final eligibility read and notification writes with renewals
    // and admin role changes, including when a page is retried.
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR SHARE`;
    if (
      await tx.subscriptionChange.findFirst({
        where: { organizationId, id: { gt: changeId } },
        select: { id: true },
      })
    )
      return;
    const { state, periodEnd } = change;
    if (state !== "expired" && state !== "trial" && state !== "pastDue")
      throw Error("Unsupported subscription dispatch");
    if (state !== "expired" && (!periodEnd || periodEnd <= new Date())) return;
    const { page, next } = await adminPage(tx, organizationId, afterMember);
    const until = periodEnd?.toISOString().slice(0, 16).replace("T", " ");
    const message =
      state === "pastDue"
        ? "Your workspace renewal payment failed. Paid features remain available until " +
          until +
          " UTC. Review Billing before then to avoid returning to Free. Exams in progress can continue."
        : state === "trial"
          ? "Your workspace started a Professional trial. It returns to Free on " +
            until +
            " UTC with no charge."
          : "A workspace you administer has moved to Free. Exams in progress can continue. Check Billing before scheduling new exams.";
    const notices = await tx.notice.createManyAndReturn({
      data: page.map(({ userId }) => ({
        userId,
        message,
        subscriptionOrganizationId: organizationId,
        subscriptionChangeId: changeId,
      })),
      skipDuplicates: true,
      select: { userId: true },
    });
    const recipients = new Set(notices.map((row) => row.userId));
    for (const admin of page) {
      if (!recipients.has(admin.userId)) continue;
      await enqueueMail(tx, env.AUTH_SECRET, {
        to: admin.user.email,
        subject:
          state === "pastDue"
            ? "Your workspace renewal payment failed"
            : state === "trial"
              ? "Your Professional trial has started"
              : "Workspace access has changed",
        text: message + "\n\n" + env.WEB_ORIGIN + "/workspace/billing",
        expiry: {
          state,
          memberId: admin.id,
          organizationId,
          changeId: String(changeId),
        },
      });
    }
    if (next)
      await tx.subscriptionDispatch.create({
        data: { changeId, afterMember: next },
      });
  });
}

export async function reconcileSubscriptions(
  db: PrismaClient,
  env: Environment,
) {
  const due = await db.organization.findMany({
    where: { periodEnd: { lte: new Date() } },
    orderBy: [{ periodEnd: "asc" }, { id: "asc" }],
    select: { id: true },
    take: batch,
  });
  for (const { id } of due) {
    try {
      await expireSubscription(db, id);
    } catch {
      logger.error(
        { organizationId: id },
        "Subscription expiry failed, retrying",
      );
    }
  }
  const pages = await db.subscriptionDispatch.findMany({
    where: { dueAt: { lte: new Date() } },
    orderBy: [{ dueAt: "asc" }, { changeId: "asc" }],
    take: batch,
  });
  for (const { changeId, afterMember } of pages) {
    try {
      await dispatchSubscription(db, env, changeId);
    } catch {
      logger.error("Subscription notice failed, retrying");
      await db.subscriptionDispatch.updateMany({
        where: { changeId, afterMember },
        data: { dueAt: new Date(Date.now() + 60000) },
      });
    }
  }
}

export async function startSubscriptionWorker(
  db: PrismaClient,
  env: Environment,
) {
  const options = queueOptions(env);
  const name = "subscription-expiry";
  const queue = new Queue(name, options);
  await queue.upsertJobScheduler(
    "due-subscriptions",
    { every: 30000 },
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
        throw Error("Invalid subscription job");
      await reconcileSubscriptions(db, env);
    },
    options,
  );
  worker.on("error", () =>
    logger.error("Subscription worker connection failed"),
  );
  worker.on("failed", () => logger.error("Subscription reconciliation failed"));
  return async () => {
    await worker.close();
    await queue.close();
  };
}
