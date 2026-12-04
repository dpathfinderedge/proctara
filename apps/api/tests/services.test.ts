import { Queue, QueueEvents } from "bullmq";
import { test, expect } from "vitest";
import { readEnvironment } from "../src/config.js";
import { queueOptions, startWorker } from "../src/queue.js";
import { services } from "../src/services.js";
test("Postgres, Redis and a worker round trip", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test")
    throw Error("Use isolated test services with APP_ENV=test");
  const deps = services(env);
  const options = queueOptions(env);
  const queue = new Queue("operations", options);
  const events = new QueueEvents("operations", options);
  const worker = startWorker(env);
  try {
    await Promise.all([events.waitUntilReady(), worker.waitUntilReady()]);
    await deps.ready();
    const job = await queue.add(
      "ping",
      {},
      { removeOnComplete: 20, removeOnFail: 20 },
    );
    expect(await job.waitUntilFinished(events, 5000)).toBe("pong");
  } finally {
    await Promise.all([
      worker.close(),
      events.close(),
      queue.close(),
      deps.close(),
    ]);
  }
}, 15000);
