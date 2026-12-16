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

export async function expireAttempts(db: PrismaClient) {
  return db.$executeRaw`WITH due AS (
 SELECT id FROM "ExamAttempt" WHERE "finishedAt" IS NULL AND "deadline" <= clock_timestamp() AT TIME ZONE 'UTC'
 ORDER BY "deadline" LIMIT 100 FOR UPDATE SKIP LOCKED)
 UPDATE "ExamAttempt" SET "finishedAt"="deadline","outcome"='expired' FROM due WHERE "ExamAttempt".id=due.id`;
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
