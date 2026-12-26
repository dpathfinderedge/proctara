import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { assetKey } from "../apps/api/src/files/assets";
import { storage } from "../apps/api/src/files/storage";
import {
  expect,
  type Page,
  type Request,
  type Response,
} from "@playwright/test";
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
export async function checkSignalValidation(page: Page, report: Response) {
  expect(report.ok()).toBe(true);
  const request = report.request();
  const workspace = await request.headerValue("x-proctara-workspace");
  if (!workspace) throw Error("Missing report workspace");
  const endpoint = new URL(request.url());
  const send = (fields: Record<string, string | undefined>) =>
    page.request.post(endpoint.pathname, {
      headers: { Origin: endpoint.origin, "X-Proctara-Workspace": workspace },
      data: { ...request.postDataJSON(), ...fields },
    });

  // Connection events, evidence and timestamps come from the server.
  for (const fields of [
    { kind: "connectionGap" },
    { kind: "takeover" },
    { kind: "snapshot" },
    { recordedAt: new Date().toISOString() },
    { organizationId: randomUUID() },
  ]) {
    const response = await send(fields);
    expect(response.status()).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "INVALID_INPUT" },
    });
  }
  for (const fields of [
    { expectedUserId: randomUUID() },
    { attemptId: randomUUID() },
    { clientId: randomUUID() },
    { kind: "cameraInterrupted" },
  ]) {
    const response = await send(fields);
    expect(response.status()).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "ACCESS_DENIED" },
    });
  }
}

export async function checkRetention(page: Page, access: Request) {
  const env = isolatedEnvironment();
  const organizationId = await access.headerValue("x-proctara-workspace");
  const signalId: unknown = access.postDataJSON().signalId;
  if (!organizationId || typeof signalId !== "string")
    throw Error("Missing evidence scope");
  const endpoint = new URL(access.url());
  const grant = () =>
    page.request.post(endpoint.pathname, {
      headers: {
        Origin: endpoint.origin,
        "X-Proctara-Workspace": organizationId,
      },
      data: { signalId },
    });
  const store = storage({
    ...env,
    R2_ENDPOINT: "http://127.0.0.1:4199",
    R2_BUCKET: "exam-test",
    R2_ACCESS_KEY_ID: "test",
    R2_SECRET_ACCESS_KEY: "test",
    CLAMAV_HOST: "127.0.0.1",
  });
  const deps = services(env);
  const { db } = deps;
  try {
    const where = {
      organizationId,
      evidenceSignalId: signalId,
      purpose: "evidence",
      state: "ready",
    };
    const asset = await db.privateAsset.findFirstOrThrow({
      where,
      select: { id: true, bytes: true },
    });
    const usage = async () =>
      (
        await db.privateAsset.aggregate({
          where: { organizationId, sourceId: null },
          _sum: { bytes: true },
        })
      )._sum.bytes ?? 0;
    const before = await usage();
    expect(asset.bytes).toBeGreaterThan(0);
    expect(before).toBeGreaterThan(asset.bytes);
    const raw = assetKey(asset.id);
    const clean = assetKey(asset.id, true);
    const status = async (key: string) => {
      const response = await fetch(await store.download(key));
      await response.body?.cancel();
      return response.status;
    };
    // Recreate a late PUT so both deletion paths must actually remove data.
    expect(await status(raw)).toBe(404);
    await store.write(raw, await store.read(clean, asset.bytes));

    // Shorten just this fixture's deadline. Only the independent worker can
    // reclaim it, on the normal five-second BullMQ schedule.
    const deadline = Date.now() + 14000;
    await db.privateAsset.update({
      where: { ...where, id: asset.id },
      data: { expiresAt: new Date(deadline) },
    });
    await delay(6000);
    expect(await status(raw)).toBe(200);
    expect(await status(clean)).toBe(200);
    expect(await usage()).toBe(before);
    const requested = Date.now();
    const allowed = await grant();
    expect(allowed.status()).toBe(200);
    const seconds = (await allowed.json()).data.seconds;
    expect(seconds).toBeGreaterThan(0);
    expect(requested + seconds * 1000).toBeLessThan(deadline);
    await delay(deadline - Date.now() + 50);
    expect((await grant()).status()).toBe(403);
    await expect
      .poll(
        () =>
          db.privateAsset.count({ where: { organizationId, id: asset.id } }),
        { timeout: 20000 },
      )
      .toBe(0);
    const elapsed = Date.now() - deadline;
    expect(await status(raw)).toBe(404);
    expect(await status(clean)).toBe(404);
    expect(await usage()).toBe(before - asset.bytes);
    expect(
      await db.browserSignal.count({ where: { organizationId, id: signalId } }),
    ).toBe(1);
    expect(
      await db.auditEvent.count({
        where: {
          organizationId,
          targetId: signalId,
          action: "evidence.expired",
        },
      }),
    ).toBe(1);
    console.log(
      "Scheduled evidence cleanup observed after ms",
      elapsed,
      "bytes released",
      asset.bytes,
    );
  } finally {
    store.close();
    await deps.close();
  }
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
          capabilities: [
            "browserProctoring",
            "webcamProctoring",
            "reportExports",
          ],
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
        // All commands go to 4100 through Next. Observe from a different process.
        url.port = "4101";
        const socket = new WebSocket(url);
        const result = { status: "opening", updates: 0, unexpected: false };
        socket.onmessage = ({ data }) => {
          if (typeof data !== "string") return;
          if (data.startsWith("0")) socket.send(frame);
          if (data === "2") socket.send("3");
          if (data.startsWith("40")) result.status = "connected";
          if (data === '42["progress:changed"]') result.updates++;
          else if (data.startsWith("42")) result.unexpected = true;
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
      return {
        async revoked() {
          await expect.poll(status, { timeout: 8000 }).toBe("revoked");
          await state.dispose();
        },
        async changed() {
          await expect
            .poll(() => state.evaluate((s) => s.updates))
            .toBeGreaterThan(0);
          expect(await state.evaluate((s) => s.unexpected)).toBe(false);
        },
      };
    },
  };
}

// Record only stage names, relative timings and status codes. Never log
// request bodies, camera frames, signed URLs, headers or user identifiers.
function observeStills(page: Page) {
  const started = performance.now();
  const events: string[] = [];
  function record(stage: string) {
    events.push(Math.round(performance.now() - started) + "ms " + stage);
  }
  function stage(request: Request) {
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/evidence") && request.method() === "POST")
      return request.postDataJSON().action === "reserve" ? "reserve" : "submit";
    if (path.startsWith("/exam-test/quarantine/") && request.method() === "PUT")
      return "upload";
  }
  function response(reply: Response) {
    const step = stage(reply.request());
    if (step) record(step + " " + reply.status());
  }
  function failed(request: Request) {
    const step = stage(request);
    if (step) record(step + " failed");
  }
  page.on("response", response);
  page.on("requestfailed", failed);
  return {
    record,
    finish() {
      page.off("response", response);
      page.off("requestfailed", failed);
      console.log("Webcam pipeline:", events.join(", "));
    },
  };
}

// Chromium uses a simulated video device. Only the schedule is seeded.
export async function checkWebcam(page: Page, screenshot: string, png: Buffer) {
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
      include: { assignment: true },
    });
    const { membershipId } = recipient;
    const assignmentId = randomUUID(),
      end = new Date(Date.now() + 3600000);
    await db.assignment.create({
      data: {
        ...recipient.assignment,
        browserControls: ["focus"],
        attemptLimit: 2,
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
    await page.goto("/workspace/my-assessments/" + assignmentId);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button("Run checks").click();
    await expect(button("Start exam")).toBeDisabled();
    const watchCamera = () =>
      page.evaluate(() => {
        const get = navigator.mediaDevices.getUserMedia.bind(
          navigator.mediaDevices,
        );
        navigator.mediaDevices.getUserMedia = async (options) => {
          const stream = await get(options);
          Object.assign(window, { examTracks: stream.getTracks() });
          return stream;
        };
      });
    await watchCamera();
    await page.getByLabel(/I agree to periodic camera stills/).check();
    const trace = observeStills(page);
    const attempts = "**/assignments/mine/" + assignmentId + "/attempts";
    let missed = 0;
    // Drop read heartbeats for an entire three-still capture cycle. Keep
    // the evidence channel live so it cannot mask loss of exam contact.
    await page.route(attempts, (route) => {
      if (route.request().postDataJSON().action !== "read")
        return route.continue();
      missed++;
      return route.abort("internetdisconnected");
    });
    const tracks = () =>
      page.evaluate(() =>
        (
          window as Window & { examTracks?: MediaStreamTrack[] }
        ).examTracks?.map((t) => [t.kind, t.readyState]),
      );
    try {
      await button("Start exam").click();
      await expect(page.getByText(/Camera on · Stills every/)).toBeVisible({
        timeout: 22000,
      });
      expect(await tracks()).toEqual([["video", "live"]]);
      await expect(
        page.getByText("Last still sent for validation."),
      ).toBeVisible({ timeout: 25000 });
      await page.screenshot({ path: screenshot });
      const snapshots = () =>
        db.browserSignal.count({
          where: {
            organizationId,
            kind: "snapshot",
            attempt: { assignmentId },
          },
        });
      for (const count of [1, 2, 3]) {
        await expect
          .poll(snapshots, { timeout: count === 1 ? 20000 : 45000 })
          .toBe(count);
        trace.record("validated " + count);
        if (count === 2) {
          // Reconnect during the enforced interval to exercise real throttling.
          await page.evaluate(() => {
            const track = (
              window as Window & { examTracks?: MediaStreamTrack[] }
            ).examTracks?.[0];
            track?.stop();
            track?.dispatchEvent(new Event("ended"));
          });
          await expect(page.getByText(/Camera interrupted/)).toBeVisible();
          const early = page.waitForResponse(
            (reply) =>
              reply.url().endsWith("/evidence") && reply.status() === 429,
            { timeout: 15000 },
          );
          await button("Reconnect camera").click();
          await expect(
            page.getByText(/Camera on · Stills every/),
          ).toBeVisible();
          expect(await tracks()).toEqual([["video", "live"]]);

          const response = await early;
          expect((await response.json()).error.code).toBe("EVIDENCE_INTERVAL");
          const delay = Number(await response.headerValue("retry-after"));
          expect(Number.isInteger(delay)).toBe(true);
          expect(delay).toBeGreaterThan(0);
          expect(delay).toBeLessThanOrEqual(30);
          await expect(
            page.getByText("Waiting for the next scheduled still."),
          ).toBeVisible();
          await page.waitForResponse(
            (reply) => reply.url().endsWith("/evidence") && reply.ok(),
            { timeout: (delay + 3) * 1000 },
          );
        }
      }
    } catch (error) {
      const rows = await db.privateAsset.findMany({
        where: {
          organizationId,
          purpose: "evidence",
          attempt: { assignmentId },
        },
        orderBy: { createdAt: "asc" },
        select: { state: true },
        take: 5,
      });
      const state = await page.evaluate(() => ({
        hidden: document.hidden,
        online: navigator.onLine,
        tracks: (
          window as Window & { examTracks?: MediaStreamTrack[] }
        ).examTracks?.map((t) => [t.readyState, t.muted]),
      }));
      trace.record(JSON.stringify({ rows, state }));
      throw error;
    } finally {
      trace.finish();
    }

    const current = await db.examAttempt.findFirstOrThrow({
      where: { organizationId, assignmentId, membershipId, number: 1 },
      select: { id: true, deadline: true, lastContactAt: true },
    });
    if (!current.lastContactAt) throw Error("Missing initial heartbeat");
    const silence = Date.now() - current.lastContactAt.getTime();
    expect(silence).toBeGreaterThan(45000);
    expect(missed).toBeGreaterThanOrEqual(3);
    await page.unroute(attempts);
    const recovered = page.waitForResponse(
      (reply) =>
        reply.url().endsWith("/" + assignmentId + "/attempts") && reply.ok(),
    );
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const state = (await (await recovered).json()).data;
    expect(state).toMatchObject({
      id: current.id,
      state: "active",
      deadline: current.deadline.toISOString(),
    });
    expect(
      await db.browserSignal.count({
        where: { organizationId, attemptId: current.id, kind: "connectionGap" },
      }),
    ).toBe(1);
    console.log("Heartbeat recovery ms", silence, "missed reads", missed);
    await button("Exit exam").click();
    await button("Exit without submitting").click();
    await expect.poll(tracks).toEqual([["video", "ended"]]);
    await expect
      .poll(
        () =>
          db.browserSignal.count({
            where: {
              organizationId,
              kind: "cameraInterrupted",
              attempt: { assignmentId },
            },
          }),
        { timeout: 30000 },
      )
      .toBe(1);
    await button("Run checks").click();
    await page.getByLabel(/I agree to periodic camera stills/).check();
    await button("Resume exam").click();
    await expect.poll(tracks).toEqual([["video", "live"]]);
    await submitWithCamera(page, png);
    await expect.poll(tracks).toEqual([["video", "ended"]]);

    await button("Return to instructions").click();
    await button("Run checks").click();
    await watchCamera();
    await page.getByLabel(/I agree to periodic camera stills/).check();
    await button("Start exam").click();
    await expect(page.getByText(/Camera on · Stills every/)).toBeVisible();
    expect(await tracks()).toEqual([["video", "live"]]);

    // Shorten only this isolated attempt. Resume from a background tab
    // to pick up the authoritative deadline, then withhold the receipt.
    const where = {
      assignmentId_membershipId_number: {
        assignmentId,
        membershipId,
        number: 2,
      },
    };
    await db.examAttempt.update({
      where,
      data: { deadline: new Date(Date.now() + 6500) },
    });
    const refresh = () =>
      page.evaluate(() =>
        document.dispatchEvent(new Event("visibilitychange")),
      );
    await refresh();
    const room = page.getByRole("dialog", { name: "Assessment" });
    await expect(room.getByRole("timer")).toHaveText(/00:00:0[1-7]/);
    await page.route(attempts, (route) => route.abort("internetdisconnected"));
    await expect.poll(tracks, { timeout: 12000 }).toEqual([["video", "ended"]]);
    await expect(room.getByText("Submission received")).toHaveCount(0);
    await page.unroute(attempts);
    await refresh();
    await expect(room.getByText(/Time expired/)).toBeVisible({
      timeout: 12000,
    });
    const expired = await db.examAttempt.findUniqueOrThrow({ where });
    expect(expired.outcome).toBe("expired");
    // The independent worker must finalize the blank, expired attempt even
    // though the browser was disconnected at the deadline.
    await expect
      .poll(
        () =>
          db.attemptGrade.count({
            where: {
              organizationId,
              attemptId: expired.id,
              finalizedAt: { not: null },
            },
          }),
        { timeout: 25000 },
      )
      .toBe(1);
    const grade = await db.attemptGrade.findUniqueOrThrow({
      where: { attemptId: expired.id },
    });
    expect(grade.breakdown).toMatchObject({ total: "0", percentage: "0.00" });
    return end.toISOString();
  } finally {
    await deps.close();
  }
}

async function submitWithCamera(page: Page, png: Buffer) {
  const room = page.getByRole("dialog", { name: "Assessment" });
  const click = (name: string) =>
    room.getByRole("button", { name, exact: true }).click();
  // The published assessment shuffles the three questions.
  for (let number = 1; number <= 3; number++) {
    await expect(
      room.getByText("Question " + number + " of 3", { exact: true }),
    ).toBeVisible();
    const picker = room.locator('input[type="file"]');
    if (await picker.count()) {
      await picker.setInputFiles({
        name: "plan.png",
        mimeType: "image/png",
        buffer: png,
      });
      await expect(room.getByText(/Scan passed/)).toBeVisible({
        timeout: 30000,
      });
      await click("Attach file");
    } else if (await room.getByLabel("Your answer").count()) {
      await room.getByLabel("Your answer").fill("Assembly point");
    } else {
      await room.getByLabel("Evacuation plan").check();
      await room.getByLabel("Exit map").check();
    }
    await expect(room.getByText("Answer saved")).toBeVisible();
    await click(number === 3 ? "Submit exam" : "Next question");
  }
  const attempts = "**/assignments/mine/*/attempts";
  let release: () => void = () => {};
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(attempts, async (route) => {
    if (route.request().postDataJSON().action !== "submit")
      return route.continue();
    const response = await route.fetch();
    await waiting;
    await route.fulfill({ response });
  });
  try {
    const sent = page.waitForRequest(
      (request) =>
        request.url().endsWith("/attempts") &&
        request.postDataJSON().action === "submit",
    );
    await click("Confirm submission");
    await sent;
    await expect(room.getByText("Submission received")).toHaveCount(0);
    await expect(
      room.getByRole("button", { name: "Reconnect camera" }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          (window as Window & { examTracks?: MediaStreamTrack[] })
            .examTracks?.[0]?.readyState,
      ),
    ).toBe("ended");
  } finally {
    release();
  }

  await expect(room.getByText("Submission received")).toBeVisible();
}
