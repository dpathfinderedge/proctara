import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { expect, test } from "vitest";
import { exportRequest } from "@proctara/contracts";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision } from "../src/identity/tenancy.js";
import {
  requestExport,
  downloadExport,
  authorizeExport,
} from "../src/reports/service.js";

test("export slots are shared across sessions and rechecked after a concurrent downgrade", async () => {
  const config = readEnvironment();
  if (config.APP_ENV !== "test") throw Error("Use isolated test services");
  const env = {
    ...config,
    R2_ENDPOINT: "http://127.0.0.1:4199",
    R2_ACCESS_KEY_ID: "test",
    R2_SECRET_ACCESS_KEY: "test",
    R2_BUCKET: "test",
    CLAMAV_HOST: "localhost",
  };
  const deps = services(env);
  const { db } = deps;
  const userId = randomUUID();
  try {
    const sessionId = randomUUID();
    await db.user.create({
      data: {
        id: userId,
        name: "Export fixture",
        email: userId + "@example.test",
        emailVerified: true,
      },
    });
    const session = { userId, expiresAt: new Date(Date.now() + 3600000) };
    await db.session.create({
      data: { ...session, id: sessionId, token: randomUUID() },
    });
    await db.$transaction(async (tx) =>
      provision(
        tx,
        await principal(tx, sessionId),
        "Export quota",
        randomUUID(),
      ),
    );
    const admin = await principal(db, sessionId);
    const organizationId = admin.activeOrganizationId;
    if (!organizationId) throw Error("Missing workspace");
    const second = await db.session.create({
      data: {
        ...session,
        id: randomUUID(),
        token: randomUUID(),
        activeOrganizationId: organizationId,
      },
    });
    const other = await principal(db, second.id);
    const plan = await db.plan.create({
      data: { id: randomUUID(), capabilities: ["reportExports"] },
    });
    const where = { id: organizationId };
    await db.organization.update({ where, data: { planId: plan.id } });
    const request = () =>
      exportRequest.parse({
        requestKey: randomUUID(),
        input: { source: "audit", format: "csv", filters: {} },
      });
    const queue = (actor = admin, body = request()) =>
      db.$transaction(async (tx) => {
        const result = await requestExport(tx, actor, body, env);
        // Keep these jobs out of other suites' background-worker sweeps.
        await tx.reportExport.update({
          where: { id: result.id },
          data: { dueAt: new Date(result.expiresAt) },
        });
        return result;
      });
    const body = request();
    const [one, again] = await Promise.all([
      queue(admin, body),
      queue(admin, body),
    ]);
    expect(again).toEqual(one);
    await expect(queue(other, body)).rejects.toMatchObject({ status: 403 });
    const two = await queue(other);
    const race = await Promise.allSettled([queue(), queue(other)]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(race.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "EXPORT_BUSY" },
    });
    await expect(queue(admin, body)).resolves.toEqual(one);
    const count = () => db.reportExport.count({ where: { organizationId } });
    expect(await count()).toBe(3);
    await db.reportExport.update({
      where: { id: two.id },
      data: { state: "ready", attempts: 1, dueAt: new Date(two.expiresAt) },
    });

    // Hold both rows until the competing request is actually waiting. Sleeping
    // for a fixed time here can miss the race on a slow CI machine.
    let pending: Promise<PromiseSettledResult<unknown>[]> | undefined;
    await db.$transaction(async (tx) => {
      await tx.organization.update({ where, data: { planId: "free" } });
      await tx.$queryRaw`SELECT id FROM "Membership" WHERE "organizationId"=${organizationId} AND "userId"=${userId} FOR UPDATE`;
      pending = Promise.allSettled([queue()]);
      for (let i = 0; i < 100; i++) {
        const [row] = await tx.$queryRaw<{ waiting: boolean }[]>`SELECT EXISTS (
          SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
        ) AS waiting`;
        if (row?.waiting) return;
        await delay(10);
      }
      throw Error("Export request never reached the lock");
    });
    expect(await pending).toMatchObject([
      { status: "rejected", reason: { code: "PLAN_RESTRICTED" } },
    ]);
    await expect(queue(admin, body)).rejects.toMatchObject({
      code: "PLAN_RESTRICTED",
    });
    await expect(
      db.$transaction((tx) => downloadExport(tx, other, two.id, env)),
    ).rejects.toMatchObject({ code: "PLAN_RESTRICTED" });
    expect(await count()).toBe(3);
    expect(
      await db.auditEvent.count({
        where: { organizationId, action: "export.requested" },
      }),
    ).toBe(3);
    const job = await db.reportExport.findUniqueOrThrow({
      where: { id: one.id },
    });
    await expect(authorizeExport(db, admin, job)).rejects.toMatchObject({
      code: "PLAN_RESTRICTED",
    });
    expect(
      await db.auditEvent.count({
        where: { organizationId, action: "export.downloadGranted" },
      }),
    ).toBe(0);
  } finally {
    await db.reportExport.deleteMany({ where: { membership: { userId } } });
    await deps.close();
  }
}, 30000);
