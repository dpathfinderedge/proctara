import { expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { services } from "../apps/api/src/services";
import { readEnvironment } from "../apps/api/src/config";

export async function enableMonitoring(page: Page) {
  const env = readEnvironment();
  const url = new URL(env.DATABASE_URL);
  if (
    env.APP_ENV !== "test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.port !== "55432" ||
    url.pathname !== "/proctara"
  )
    throw Error("Expected isolated Playwright database");
  const me = await (await page.request.get("/api/v1/identity/me")).json();
  const organizationId = me.data.activeOrganizationId;
  if (typeof organizationId !== "string") throw Error("Missing test workspace");
  const planId = "monitor-" + randomUUID();
  const deps = services(env);
  try {
    await deps.db.$transaction(async (tx) => {
      await tx.plan.create({
        data: {
          id: planId,
          capabilities: ["browserProctoring", "webcamProctoring"],
        },
      });
      await tx.organization.update({
        where: { id: organizationId, planId: "free" },
        data: { planId },
      });
    });
  } finally {
    await deps.close();
  }
  return async () => {
    const cleanup = services(env);
    try {
      await cleanup.db.$transaction(async (tx) => {
        await tx.organization.update({
          where: { id: organizationId, planId },
          data: { planId: "free" },
        });
        await tx.plan.delete({ where: { id: planId } });
      });
    } finally {
      await cleanup.close();
    }
  };
}

// Forward every frame to the real server. Only the transport interruption
// is induced here, so the Socket.IO client's reconnect path runs normally.
export async function trackProgress(page: Page) {
  let connections = 0;
  let handshake = "";
  let interrupt: (() => Promise<void>) | undefined;
  const changes: string[] = [];
  await page.routeWebSocket(/\/api\/live\?/, (client) => {
    const server = client.connectToServer();
    if (new URL(client.url()).searchParams.get("feed") === "notices") return;
    client.onMessage((frame) => {
      if (typeof frame === "string" && frame.startsWith("40{"))
        handshake = frame;
      server.send(frame);
    });
    server.onMessage((frame) => {
      if (typeof frame === "string") {
        if (frame.startsWith("40{")) connections++;
        if (frame.startsWith("42")) changes.push(frame);
      }
      client.send(frame);
    });
    interrupt = async () => {
      await client.close({ code: 1012, reason: "Restart" });
      await server.close();
    };
  });
  return {
    changes,
    async reconnect() {
      if (!interrupt || !handshake) throw Error("Missing live subscription");
      const before = connections;
      const refreshed = page.waitForResponse(
        (response) =>
          connections > before &&
          response.request().method() === "GET" &&
          /\/api\/v1\/assignments\/[a-f0-9-]{36}/.test(response.url()) &&
          response.ok(),
      );
      await interrupt();
      await refreshed;
      await expect(page.getByText("Live updates connected")).toBeVisible();
    },
    // Use a separate tab without the app's BroadcastChannel listener to
    // prove that the server itself removes a previously authorized socket.
    async watch(tab: Page, allowed = true) {
      const state = await tab.evaluateHandle((frame) => {
        const url = new URL(
          "/api/live?EIO=4&transport=websocket",
          location.href,
        );
        url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(url);
        const result = { status: "opening" };
        socket.onmessage = ({ data }) => {
          if (typeof data !== "string") return;
          if (data.startsWith("0")) socket.send(frame);
          if (data === "2") socket.send("3");
          if (data.startsWith("40")) result.status = "connected";
          if (data === "41") result.status = "revoked";
          if (data.startsWith("44")) {
            result.status = "denied";
            socket.close();
          }
        };
        return result;
      }, handshake);
      const status = () => state.evaluate((s) => s.status);
      await expect.poll(status).toBe(allowed ? "connected" : "denied");
      return async () => {
        await expect.poll(status, { timeout: 8000 }).toBe("revoked");
        await state.dispose();
      };
    },
  };
}
