import { Queue, QueueEvents } from "bullmq";
import { test, expect } from "vitest";
import { readEnvironment } from "../src/config.js";
import { queueOptions, startWorker } from "../src/queue.js";
import { services } from "../src/services.js";
import { liveRelay, liveRoom } from "../src/assignments/live-relay.js";

test("live relay ignores invalid messages, suppresses echoes and keeps local delivery offline", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services");
  const deps = services(env);
  const local: string[] = [];
  const remote: string[] = [];
  const first = liveRelay(deps.redis, env.APP_ENV, (action) =>
    local.push(action),
  );
  const second = liveRelay(deps.redis, env.APP_ENV, (action, room) =>
    remote.push(action + ":" + room),
  );
  try {
    const topic = "proctara:test:live:v1";
    await expect.poll(() => deps.redis.publish(topic, "{")).toBe(2);
    await deps.redis.publish(
      topic,
      JSON.stringify({ action: "revoke", room: "invalid" }),
    );
    first.send("notice", "notices:test");
    first.send("revoke", "member:test");
    await expect
      .poll(() => [...remote])
      .toEqual([
        "notice:" + liveRoom("notices:test"),
        "revoke:" + liveRoom("member:test"),
      ]);
    expect(local).toEqual(["notice", "revoke"]);
    deps.redis.disconnect();
    first.send("progress", "progress:test");
    expect(local).toEqual(["notice", "revoke", "progress"]);
  } finally {
    first.close();
    second.close();
    await deps.close();
  }
});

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
