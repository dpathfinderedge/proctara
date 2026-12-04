import { Worker, UnrecoverableError } from "bullmq";
import { z } from "zod";
import type { Environment } from "./config.js";
import { logger } from "./logger.js";
export function queueOptions(env: Environment) {
  const url = new URL(env.REDIS_URL);
  return {
    prefix: "proctara:" + env.APP_ENV,
    connection: {
      host: url.hostname,
      port: Number(url.port || 6379),
      username: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      db: Number(url.pathname.slice(1) || 0),
      ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    },
  };
}
export function startWorker(env: Environment) {
  const worker = new Worker<unknown, string>(
    "operations",
    async (job) => {
      if (
        job.name !== "ping" ||
        !z.strictObject({}).safeParse(job.data).success
      )
        throw new UnrecoverableError("Unsupported operation");
      return "pong";
    },
    queueOptions(env),
  );
  worker.on("error", () => logger.error("Worker connection failed"));
  worker.on("failed", (job) =>
    logger.error({ jobId: job?.id }, "Operational job failed"),
  );
  return worker;
}
