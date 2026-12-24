import { reconcileResults } from "./release.js";
import { reconcileGrades } from "./grading.js";
import { submissionMessage } from "./submissions.js";
import { finalize } from "./finalization.js";
import { Queue, Worker } from "bullmq";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { queueOptions } from "../queue.js";
import { logger } from "../logger.js";
import { enqueueMail } from "../identity/mail.js";
import { currentMessage } from "./messages.js";

export async function dispatch(db: PrismaClient, env: Environment, id: string) {
  return db.$transaction(async (tx) => {
    const now = new Date();
    const claimed = await tx.assignmentMessage.updateMany({
      where: { id, processedAt: null, dueAt: { lte: now } },
      data: { processedAt: now },
    });
    if (!claimed.count) return false;
    const message = await currentMessage(tx, id);
    if (!message) return false;
    const { userId, to, subject, text } = message;
    await tx.notice.create({ data: { userId, message: text } });
    await enqueueMail(tx, env.AUTH_SECRET, {
      to,
      subject,
      text: text + "\n\nOpen Proctara: " + env.WEB_ORIGIN + "/workspace",
      assignmentMessageId: id,
    });
    return true;
  });
}

export async function dispatchReceipt(
  db: PrismaClient,
  env: Environment,
  id: string,
) {
  return db.$transaction(async (tx) => {
    const claim = await tx.examAttempt.updateMany({
      where: {
        id,
        receiptDueAt: { lte: new Date() },
        finishedAt: { not: null },
      },
      data: { receiptDueAt: null },
    });
    if (!claim.count) return false;
    const message = await submissionMessage(tx, id);
    if (!message) return false;
    const { userId, to, subject, path, text } = message;
    await tx.notice.create({ data: { userId, message: text } });
    await enqueueMail(tx, env.AUTH_SECRET, {
      to,
      subject,
      text:
        text + "\n\nView your assessment in Proctara\n" + env.WEB_ORIGIN + path,
      submissionAttemptId: id,
    });
    return true;
  });
}
export async function reconcileReceipts(db: PrismaClient, env: Environment) {
  const due = await db.examAttempt.findMany({
    where: { receiptDueAt: { lte: new Date() } },
    select: { id: true, receiptDueAt: true },
    orderBy: [{ receiptDueAt: "asc" }, { id: "asc" }],
    take: 50,
  });
  for (const { id, receiptDueAt } of due) {
    try {
      await dispatchReceipt(db, env, id);
    } catch {
      logger.error({ attemptId: id }, "Submission receipt failed, retrying");
      await db.examAttempt.updateMany({
        where: { id, receiptDueAt },
        data: { receiptDueAt: new Date(Date.now() + 60000) },
      });
    }
  }
}
export async function expireAttempts(db: PrismaClient) {
  return finalize(db, { kind: "sweep" });
}
export async function startAssignmentWorker(
  db: PrismaClient,
  env: Environment,
) {
  const options = queueOptions(env);
  const name = "assignment-messages";
  const queue = new Queue(name, options);
  await queue.upsertJobScheduler(
    "due-messages",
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
        throw Error("Invalid assignment job");
      await expireAttempts(db);
      await reconcileReceipts(db, env);
      await reconcileGrades(db);
      await reconcileResults(db, env);
      const due = await db.assignmentMessage.findMany({
        where: { processedAt: null, dueAt: { lte: new Date() } },
        select: { id: true },
        orderBy: { dueAt: "asc" },
        take: 50,
      });
      for (const { id } of due) {
        try {
          await dispatch(db, env, id);
        } catch {
          logger.error({ messageId: id }, "Assignment notice failed, retrying");
          await db.assignmentMessage.updateMany({
            where: { id, processedAt: null },
            data: { dueAt: new Date(Date.now() + 60000) },
          });
        }
      }
    },
    options,
  );
  worker.on("error", () => logger.error("Assignment worker connection failed"));
  worker.on("failed", () => logger.error("Assignment reconciliation failed"));
  return async () => {
    await worker.close();
    await queue.close();
  };
}
