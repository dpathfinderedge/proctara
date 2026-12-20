import { expect, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { services } from "../apps/api/src/services";
import { readEnvironment } from "../apps/api/src/config";

function isolatedEnvironment() {
  const env = readEnvironment();
  const url = new URL(env.DATABASE_URL);
  if (
    env.APP_ENV !== "test" ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.port !== "55432" ||
    url.pathname !== "/proctara"
  )
    throw Error("Expected isolated Playwright database");
  return env;
}
export async function enableMonitoring(page: Page) {
  const env = isolatedEnvironment();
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

// Exercise the private evidence path with synthetic pixels only. Admission
// for real cameras stays disabled, including in this test environment.
export async function submitTestStill(page: Page, png: Buffer) {
  const deps = services(isolatedEnvironment());
  const db = deps.db;
  try {
    const me = await (await page.request.get("/api/v1/identity/me")).json();
    const organizationId = me.data.activeOrganizationId;
    if (typeof organizationId !== "string")
      throw Error("Missing learner workspace");
    const recipient = await db.assignmentRecipient.findFirstOrThrow({
      where: {
        organizationId,
        cameraAlternative: "approved",
        assignment: { security: "webcam" },
      },
      include: { assignment: true, membership: true },
    });
    const {
      membershipId,
      membership: { userId },
    } = recipient;
    const session = await db.session.findFirstOrThrow({
      where: { userId, activeOrganizationId: organizationId },
      orderBy: { updatedAt: "desc" },
    });
    const assignmentId = randomUUID(),
      clientId = randomUUID(),
      end = new Date(Date.now() + 3600000);
    await db.assignment.create({
      data: {
        ...recipient.assignment,
        id: assignmentId,
        reviewHash: randomUUID(),
        startsAt: new Date(Date.now() - 60000),
        endsAt: end,
        extendedUntil: null,
        release: "manual",
        releaseAt: null,
        createdAt: new Date(),
        closedAt: null,
        cancelledAt: null,
        revision: 0,
      },
    });
    await db.assignmentRecipient.create({
      data: { assignmentId, membershipId, organizationId },
    });
    const attempt = await db.examAttempt.create({
      data: {
        assignmentId,
        organizationId,
        membershipId,
        number: 1,
        sessionId: session.id,
        clientId,
        startedAt: new Date(),
        lastContactAt: new Date(),
        deadline: end,
        durationEnd: end,
        evidenceEnabled: true,
        sequence: [{ index: 0, options: [] }],
      },
    });
    const send = (command: Record<string, unknown>) =>
      page.request.post(
        "/api/v1/assignments/mine/" + assignmentId + "/evidence",
        {
          headers: {
            Origin: new URL(page.url()).origin,
            "X-Proctara-Workspace": organizationId,
          },
          data: {
            expectedUserId: userId,
            attemptId: attempt.id,
            clientId,
            ...command,
          },
        },
      );
    const reserved = await send({
      action: "reserve",
      bytes: png.length,
      contentType: "image/png",
    });
    await expect(reserved).toBeOK();
    const {
      data: { id, url },
    } = await reserved.json();
    if (new URL(url).origin !== "http://127.0.0.1:4199")
      throw Error("Expected test storage");
    await expect(
      await page.request.put(url, {
        headers: { "Content-Type": "image/png" },
        data: png,
      }),
    ).toBeOK();
    await expect(await send({ action: "submit", assetId: id })).toBeOK();
    await expect
      .poll(
        async () =>
          (await db.privateAsset.findUniqueOrThrow({ where: { id } })).state,
        { timeout: 30000 },
      )
      .toBe("ready");
    return end.toISOString();
  } finally {
    await deps.close();
  }
}
