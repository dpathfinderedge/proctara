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

type Job = TestRenewal & { checkout: TestCheckout };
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
  const state = remote?.state ?? "review";
  const stopSessionId =
    stopping && remote?.renewable ? row.stopSessionId : null;
  const nextPaymentAt = remote?.nextPaymentAt ?? null;
  const terminal = state === "cancelled" || state === "completed";
  const dueAt = terminal
    ? null
    : new Date(Date.now() + (stopSessionId ? 15000 : 3600000));
  await db.$transaction(async (tx) => {
    const updated = await tx.testRenewal.updateMany({
      where,
      data: {
        version: { increment: 1 },
        subscriptionCode: remote?.code ?? row.subscriptionCode,
        state,
        checkedAt: new Date(),
        nextPaymentAt,
        failures: 0,
        dueAt,
        stopSessionId,
        ...(!stopSessionId ? { stopSentAt: null } : {}),
      },
    });
    if (!updated.count) return;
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
      state: { notIn: ["cancelled", "completed"] },
    },
    include: { checkout: true },
    orderBy: { dueAt: "asc" },
    take: 10,
  });
  for (const row of due) await processRenewal(db, env, row);
}
