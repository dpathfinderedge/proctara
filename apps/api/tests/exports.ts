import { randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import { exportRequest } from "@proctara/contracts";
import type { Actor } from "../src/identity/tenancy.js";
import type { Environment } from "../src/config.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import * as files from "../src/files/storage.js";
import {
  requestExport,
  listExports,
  downloadExport,
} from "../src/reports/service.js";
import { processExports } from "../src/reports/worker.js";
import { snapshot, ReportLimit } from "../src/reports/data.js";

async function verifyReportFilters(
  db: PrismaClient,
  admin: Actor,
  organizationId: string,
  versionId: string,
) {
  const { timezone } = await db.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { timezone: true },
  });
  const { _min, _max } = await db.assignment.aggregate({
    where: { organizationId, versionId },
    _min: { startsAt: true },
    _max: { startsAt: true },
  });
  if (!_min.startsAt || !_max.startsAt) throw Error("Missing fixture dates");
  const local = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone });
  const from = local.format(_min.startsAt);
  const to = local.format(_max.startsAt);
  const before = new Date(Date.parse(from) - 86400000)
    .toISOString()
    .slice(0, 10);
  const after = new Date(Date.parse(to) + 86400000).toISOString().slice(0, 10);
  const filters = { group: "cohort" as const, versionId, page: 1 };
  const all = await snapshot(db, admin, {
    source: "performance",
    format: "csv",
    filters: { ...filters, from, to },
  });
  expect(all.rows).toHaveLength(16);
  expect(all.context.join(" ")).toContain("Eligible 6");
  for (const outside of [{ to: before }, { from: after }]) {
    const empty = await snapshot(db, admin, {
      source: "performance",
      format: "csv",
      filters: { ...filters, ...outside },
    });
    expect(empty.rows).toEqual([]);
  }
  const questions = await snapshot(db, admin, {
    source: "performance",
    format: "xlsx",
    filters: { ...filters, group: "question" },
  });
  expect(questions.rows.length).toBeGreaterThan(0);
  expect(questions.columns).not.toContain("Prompt");
  expect(JSON.stringify(questions)).not.toContain("Is it true?");
}

export async function checkExports(
  db: PrismaClient,
  config: Environment,
  admin: Actor,
  teacher: Actor,
  other: Actor,
  learner: Actor,
  planId: string,
  versionId: string,
) {
  const env = {
    ...config,
    R2_ENDPOINT: "http://127.0.0.1:4199",
    R2_BUCKET: "test",
    R2_ACCESS_KEY_ID: "test",
    R2_SECRET_ACCESS_KEY: "test",
    CLAMAV_HOST: "localhost",
  };
  const objects = new Map<string, Buffer>();
  const write = vi.fn(async (key: string, body: Buffer) => {
    objects.set(key, body);
  });
  const remove = vi.fn(async (key: string) => {
    objects.delete(key);
  });
  const original = files.storage;
  const stub = vi
    .spyOn(files, "storage")
    .mockImplementation((e) => ({ ...original(e), write, remove }));
  const where = { id: planId };
  const { capabilities } = await db.plan.findUniqueOrThrow({ where });
  const upgrade = () =>
    db.plan.update({
      where,
      data: { capabilities: [...capabilities, "reportExports"] },
    });
  const restore = () => db.plan.update({ where, data: { capabilities } });
  const input = exportRequest.parse({
    requestKey: randomUUID(),
    input: { source: "performance", filters: { versionId }, format: "csv" },
  });
  const log = exportRequest.parse({
    requestKey: randomUUID(),
    input: {
      source: "audit",
      filters: { action: "export.requested" },
      format: "csv",
    },
  });
  const create = (actor: Actor, body = input) =>
    db.$transaction((tx) => requestExport(tx, actor, body, env));
  const download = (actor: Actor, id: string) =>
    db.$transaction((tx) => downloadExport(tx, actor, id, env));
  const run = () => processExports(db, env);
  try {
    expect(await listExports(db, teacher, "performance")).toEqual({
      enabled: false,
      items: [],
    });
    await expect(create(teacher)).rejects.toMatchObject({
      code: "PLAN_RESTRICTED",
    });
    await upgrade();
    for (const actor of [other, learner])
      await expect(create(actor)).rejects.toMatchObject({ status: 403 });
    await expect(create(teacher, log)).rejects.toMatchObject({ status: 403 });
    const organizationId = admin.activeOrganizationId;
    if (!organizationId) throw Error("Missing test organization");
    await verifyReportFilters(db, admin, organizationId, versionId);
    const [first, repeat] = await Promise.all([
      create(teacher),
      create(teacher),
    ]);
    expect(first).toEqual(repeat);
    await expect(
      create(teacher, { ...input, input: { ...input.input, format: "pdf" } }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(download(teacher, first.id)).rejects.toMatchObject({
      status: 403,
    });
    await restore();
    await run();
    expect(write).not.toHaveBeenCalled();
    await upgrade();
    expect(
      (await listExports(db, teacher, "performance")).items[0],
    ).toMatchObject({ state: "failed", issue: "access" });
    const second = await create(teacher, {
      ...input,
      requestKey: randomUUID(),
    });
    write.mockRejectedValueOnce(Error("Transient storage failure"));
    await run();
    expect(
      await db.reportExport.findUniqueOrThrow({ where: { id: second.id } }),
    ).toMatchObject({ state: "queued", attempts: 1 });
    await db.reportExport.update({
      where: { id: second.id },
      data: { dueAt: new Date(0) },
    });
    await Promise.all([run(), run()]);
    expect(write).toHaveBeenCalledTimes(2);
    const [csv] = objects.values();
    expect(csv?.toString()).toContain("Eligible 6");
    expect(csv?.toString()).toContain("Average score 100%");
    expect(csv?.toString()).not.toMatch(/sessionId|feedback|answers|breakdown/);
    for (const actor of [
      admin,
      other,
      learner,
      { ...teacher, activeOrganizationId: randomUUID() },
    ])
      await expect(download(actor, second.id)).rejects.toMatchObject({
        status: 403,
      });
    await restore();
    await expect(download(teacher, second.id)).rejects.toMatchObject({
      code: "PLAN_RESTRICTED",
    });
    await upgrade();
    const grant = await download(teacher, second.id);
    expect(grant.expiresIn).toBe(60);
    expect(new URL(grant.url).pathname).toContain(
      "/" + second.id + "/2/proctara-performance.csv",
    );
    expect(
      await db.auditEvent.count({
        where: { targetId: second.id, action: "export.downloadGranted" },
      }),
    ).toBe(1);

    const history = await create(admin, log);
    await run();
    const audit = [...objects.values()].at(-1)?.toString();
    expect(audit).toContain("export.requested");
    expect(audit).toContain(second.id);
    expect(audit).not.toContain("downloadGranted");
    // Losing access during the private upload must prevent publication,
    // even if access is later restored before the cleanup sweep.
    const interrupted = await create(admin, {
      ...log,
      requestKey: randomUUID(),
    });
    write.mockImplementationOnce(async (key, body) => {
      objects.set(key, body);
      await restore();
    });
    await run();
    await upgrade();
    expect(
      await db.reportExport.findUniqueOrThrow({
        where: { id: interrupted.id },
      }),
    ).toMatchObject({ state: "failed", issue: "access", attempts: 1 });
    expect(
      await db.auditEvent.count({
        where: {
          organizationId,
          targetId: interrupted.id,
          action: "export.ready",
        },
      }),
    ).toBe(0);
    await expect(download(admin, interrupted.id)).rejects.toMatchObject({
      status: 403,
    });
    const ids = [first.id, second.id, history.id, interrupted.id];
    await db.reportExport.updateMany({
      where: { id: { in: ids } },
      data: {
        createdAt: new Date(0),
        expiresAt: new Date(1000),
        dueAt: new Date(1000),
      },
    });
    await expect(download(admin, history.id)).rejects.toMatchObject({
      status: 403,
    });
    await run();
    expect(objects.size).toBe(0);
    expect(await db.reportExport.count({ where: { id: { in: ids } } })).toBe(0);

    const action = "test.export.volume";
    await db.auditEvent.createMany({
      data: Array.from({ length: 5000 }, () => ({
        organizationId,
        action,
        targetId: randomUUID(),
        actorId: admin.user.id,
      })),
    });
    const started = performance.now();
    const large = await snapshot(db, admin, {
      source: "audit",
      format: "csv",
      filters: { action },
    });
    expect(large.rows).toHaveLength(5000);
    console.info(
      "5,000-row audit snapshot (ms)",
      Math.round(performance.now() - started),
    );
    await expect(
      snapshot(db, admin, {
        source: "audit",
        format: "pdf",
        filters: { action },
      }),
    ).rejects.toBeInstanceOf(ReportLimit);
    await db.auditEvent.deleteMany({ where: { organizationId, action } });
  } finally {
    stub.mockRestore();
    await restore();
  }
}
