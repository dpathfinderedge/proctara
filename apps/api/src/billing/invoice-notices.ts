import type { Environment } from "../config.js";
import type {
  PrismaClient,
  TestInvoiceDispatch,
  TestInvoiceState,
} from "../generated/prisma/client.js";
import { enqueueMail } from "../identity/mail.js";
import { logger } from "../logger.js";
import { adminPage, batch } from "./admin-page.js";
import { currentInvoiceNotice } from "./invoice-notice-policy.js";
import { testKey } from "./paystack.js";

function copy(state: TestInvoiceState, periodStart: Date) {
  const date = periodStart.toISOString().slice(0, 10);
  switch (state) {
    case "pending":
      return {
        subject: "Proctara test renewal scheduled",
        message:
          "A sandbox renewal is scheduled for " +
          date +
          " UTC. Review or stop the test in Billing.",
      };
    case "attention":
      return {
        subject: "Proctara test payment needs attention",
        message:
          "The sandbox payment for the period starting " +
          date +
          " UTC needs attention. Review the invoice in Billing.",
      };
    case "paid":
      return {
        subject: "Proctara test renewal confirmed",
        message:
          "The sandbox renewal for the period starting " +
          date +
          " UTC was verified. Your test receipt is available in Billing.",
      };
    default:
      throw Error("Unexpected invoice notice state");
  }
}

async function dispatchPage(
  db: PrismaClient,
  env: Environment,
  job: TestInvoiceDispatch,
) {
  const { organizationId, invoiceId, state, afterMember, dueAt } = job;
  if (!dueAt) return;
  const key = { organizationId, invoiceId, state };
  await db.$transaction(async (tx) => {
    // Lock a single cursor position. A crash rolls back the claim, notices,
    // encrypted mail and pagination together.
    const claim = await tx.testInvoiceDispatch.updateMany({
      where: { ...key, afterMember, dueAt },
      data: { dueAt: null },
    });
    if (!claim.count) return;
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR SHARE`;
    const current = await tx.testInvoiceDispatch.findFirst({
      where: { ...key, ...currentInvoiceNotice(new Date()) },
      select: { invoice: { select: { periodStart: true } } },
    });
    if (!current) return;
    const { page, next } = await adminPage(tx, organizationId, afterMember);
    const { subject, message } = copy(state, current.invoice.periodStart);
    const text = message + " No real charge or change to workspace access.";
    const created = await tx.notice.createManyAndReturn({
      data: page.map((admin) => ({
        userId: admin.userId,
        message: text,
        billingOrganizationId: organizationId,
        billingInvoiceId: invoiceId,
        billingState: state,
      })),
      skipDuplicates: true,
      select: { id: true, userId: true },
    });
    const byUser = new Map(page.map((admin) => [admin.userId, admin]));
    for (const notice of created) {
      const admin = byUser.get(notice.userId);
      if (!admin) throw Error("Missing billing recipient");
      await enqueueMail(tx, env.AUTH_SECRET, {
        to: admin.user.email,
        subject,
        text:
          text +
          "\n\nOpen Billing in the workspace you administer.\n" +
          env.WEB_ORIGIN +
          "/workspace/billing",
        billing: { memberId: admin.id, organizationId, noticeId: notice.id },
      });
    }
    if (next)
      await tx.testInvoiceDispatch.update({
        where: { organizationId_invoiceId_state: key },
        data: { afterMember: next, dueAt: new Date() },
      });
  });
}

export async function dispatchInvoiceNotices(
  db: PrismaClient,
  env: Environment,
) {
  if (!testKey(env)) return;
  const jobs = await db.testInvoiceDispatch.findMany({
    where: { dueAt: { lte: new Date() } },
    orderBy: [{ dueAt: "asc" }, { invoiceId: "asc" }, { state: "asc" }],
    take: batch,
  });
  for (const job of jobs) {
    try {
      await dispatchPage(db, env, job);
    } catch {
      logger.error("Test invoice notification failed, retrying");
      await db.testInvoiceDispatch.updateMany({
        where: { ...job },
        data: { dueAt: new Date(Date.now() + 60000) },
      });
    }
  }
}
