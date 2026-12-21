import { createHash, randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import { z } from "zod";
import type { Environment } from "../config.js";
import { logger } from "../logger.js";

// Keep raw session, member and assignment identifiers off the shared channel.
export function liveRoom(name: string) {
  return createHash("sha256").update(name).digest("hex");
}

const event = z.strictObject({
  source: z.uuid(),
  action: z.enum(["progress", "notice", "revoke"]),
  room: z.string().regex(/^[a-f0-9]{64}$/),
});
type Action = z.infer<typeof event>["action"];

export function liveRelay(
  redis: Redis,
  environment: Environment["APP_ENV"],
  deliver: (action: Action, room: string) => void,
) {
  const channel = "proctara:" + environment + ":live:v1";
  const source = randomUUID();
  // Subscription mode needs a dedicated connection. Rejoin on every ready
  // event, including after a Redis restart.
  const subscriber = redis.duplicate({ autoResubscribe: false });
  let closed = false;
  let retry: NodeJS.Timeout | undefined;
  function subscribe() {
    clearTimeout(retry);
    if (closed || subscriber.status !== "ready") return;
    void subscriber.subscribe(channel).catch(() => {
      logger.warn("Live subscription unavailable");
      if (!closed) retry = setTimeout(subscribe, 5000);
    });
  }
  subscriber.on("error", () =>
    logger.warn("Live relay connection unavailable"),
  );
  subscriber.on("ready", subscribe);
  subscriber.on("message", (topic, payload: string) => {
    if (closed || topic !== channel || payload.length > 256) return;
    let data: unknown;
    try {
      data = JSON.parse(payload);
    } catch {
      return;
    }
    const parsed = event.safeParse(data);
    if (parsed.success && parsed.data.source !== source)
      deliver(parsed.data.action, parsed.data.room);
  });
  return {
    send(action: Action, name: string) {
      if (closed) return;
      const room = liveRoom(name);
      deliver(action, room);
      // Local updates and committed exam writes must survive a broker outage.
      if (redis.status === "ready")
        void redis
          .publish(channel, JSON.stringify({ source, action, room }))
          .catch(() => logger.warn("Live update unavailable"));
    },
    close() {
      closed = true;
      clearTimeout(retry);
      subscriber.disconnect();
    },
  };
}
