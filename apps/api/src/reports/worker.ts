import { Queue, Worker } from "bullmq";
import { z } from "zod";
import type { PrismaClient, ReportExport } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { queueOptions } from "../queue.js";
import { logger } from "../logger.js";
import { principal, audit } from "../identity/tenancy.js";
import { IdentityError } from "../identity/errors.js";
import { storage } from "../files/storage.js";
import { authorizeExport, lockExportWorkspace, objectKey } from "./service.js";
import { snapshot, ReportLimit } from "./data.js";
import { render } from "./formats.js";

const leaseMs = 300000;

async function expire(db: PrismaClient, env: Environment, row: ReportExport) {
  const { id, attempts } = row;
  try {
    if (attempts) {
      const store = storage(env);
      try {
        for (let attempt = 1; attempt <= attempts; attempt++)
          await store.remove(objectKey(row, attempt));
      } finally {
        store.close();
      }
    }
    await db.reportExport.deleteMany({ where: { id, attempts } });
  } catch {
    logger.error({ exportId: id }, "Report cleanup failed, retrying");
    await db.reportExport.updateMany({
      where: { id, attempts },
      data: { dueAt: new Date(Date.now() + 60000) },
    });
  }
}

async function generate(db: PrismaClient, env: Environment, row: ReportExport) {
  const { id, organizationId, sessionId, attempts, expiresAt } = row;
  const claim = { id, attempts, state: "processing" };
  try {
    const { input, report } = await db.$transaction(
      async (tx) => {
        const actor = await principal(tx, sessionId);
        const input = await authorizeExport(tx, actor, row);
        return { input, report: await snapshot(tx, actor, input) };
      },
      { isolationLevel: "RepeatableRead", timeout: 30000 },
    );

    const { body, contentType } = await render(report, input.format);
    // A worker that lost its lease must never overwrite a newer attempt's file.
    if (row.dueAt.getTime() <= Date.now() + 20000 || expiresAt <= new Date())
      return;
    const store = storage(env);
    try {
      await store.write(objectKey(row), body, contentType);
    } finally {
      store.close();
    }
    const monitor = report.monitor;
    await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Session" WHERE id=${sessionId} FOR SHARE`;
      await lockExportWorkspace(tx, organizationId);
      const actor = await principal(tx, sessionId);
      await authorizeExport(tx, actor, { ...row, monitor });
      const saved = await tx.reportExport.updateMany({
        where: claim,
        data: { state: "ready", monitor, dueAt: expiresAt },
      });
      if (saved.count)
        await audit(tx, actor.user.id, organizationId, "export.ready", id);
    });
  } catch (error) {
    const issue =
      error instanceof IdentityError && error.status < 500
        ? "access"
        : error instanceof ReportLimit
          ? "limit"
          : attempts >= 3
            ? "unavailable"
            : null;
    const retry = new Date(Date.now() + 5000 * 2 ** (attempts - 1));
    await db.reportExport.updateMany({
      where: claim,
      data: {
        state: issue ? "failed" : "queued",
        issue,
        dueAt: issue || retry > expiresAt ? expiresAt : retry,
      },
    });
    if (!issue || issue === "unavailable")
      logger.error({ exportId: id, attempts }, "Report generation failed");
  }
}

export async function processExports(db: PrismaClient, env: Environment) {
  const due = await db.reportExport.findMany({
    where: { dueAt: { lte: new Date() } },
    orderBy: [{ dueAt: "asc" }, { id: "asc" }],
    take: 10,
  });
  for (const row of due) {
    const { id, attempts, dueAt, state, expiresAt } = row;
    if (expiresAt <= new Date()) {
      await expire(db, env, row);
      continue;
    }
    // Compare the previous lease as well as state so two schedulers cannot claim the same work.
    const where = { id, attempts, dueAt, state };
    if (attempts >= 3) {
      await db.reportExport.updateMany({
        where,
        data: { state: "failed", issue: "unavailable", dueAt: expiresAt },
      });
      continue;
    }
    const data = {
      state: "processing",
      attempts: attempts + 1,
      dueAt: new Date(Date.now() + leaseMs),
    };
    const claimed = await db.reportExport.updateMany({ where, data });
    if (claimed.count) await generate(db, env, { ...row, ...data });
  }
}

export async function startReportWorker(db: PrismaClient, env: Environment) {
  const options = queueOptions(env);
  const name = "report-exports";
  const queue = new Queue(name, options);
  await queue.upsertJobScheduler(
    "due-reports",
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
        throw Error("Invalid report job");
      await processExports(db, env);
    },
    options,
  );
  worker.on("error", () => logger.error("Report worker connection failed"));
  worker.on("failed", () => logger.error("Report reconciliation failed"));
  return async () => {
    await worker.close();
    await queue.close();
  };
}
