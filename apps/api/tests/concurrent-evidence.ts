import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import type { Environment } from "../src/config.js";
import { principal, type Actor } from "../src/identity/tenancy.js";
import { dashboard } from "../src/identity/organization.js";
import { exam } from "../src/assignments/exam.js";
import { submitEvidence } from "../src/assignments/evidence.js";
import { assetKey } from "../src/files/assets.js";
import { processAssets } from "../src/files/worker.js";

export async function concurrentEvidence(
  db: PrismaClient,
  env: Environment,
  admin: Actor,
  assignmentId: string,
  planId: string,
  {
    image,
    objects,
    blockedDeletes,
  }: {
    image: Buffer;
    objects: Map<string, Buffer>;
    blockedDeletes: Set<string>;
  },
) {
  const organizationId = admin.activeOrganizationId;
  if (env.APP_ENV !== "test" || !organizationId)
    throw Error("Expected isolated workspace");
  const usage = async () =>
    (await db.$transaction((tx) => dashboard(tx, admin))).storageUsedBytes;
  const baseline = await usage();
  const reservation = 1024 * 1024;
  await db.plan.update({
    where: { id: planId },
    data: { storageLimitBytes: BigInt(baseline + 3 * reservation) },
  });
  const clients = await Promise.all(
    Array.from({ length: 4 }, async () => {
      const id = randomUUID(),
        clientId = randomUUID();
      await db.user.create({
        data: {
          id,
          name: "Camera fixture",
          email: id + "@example.test",
          emailVerified: true,
        },
      });
      await db.session.create({
        data: {
          id,
          userId: id,
          token: randomUUID(),
          activeOrganizationId: organizationId,
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await db.membership.create({
        data: { id, userId: id, organizationId, role: "learner" },
      });
      await db.assignmentRecipient.create({
        data: { organizationId, assignmentId, membershipId: id },
      });
      const actor = await principal(db, id);
      const scope = { clientId, expectedUserId: id };
      const attempt = await db.$transaction((tx) =>
        exam(
          tx,
          actor,
          assignmentId,
          {
            ...scope,
            action: "start",
            revision: 0,
            number: 1,
            confirmedControls: ["focus"],
            confirmedCapture: {
              intervalSeconds: env.WEBCAM_INTERVAL_SECONDS,
              retentionHours: env.EVIDENCE_RETENTION_HOURS,
            },
          },
          env,
        ),
      );
      const command = (input: Parameters<typeof submitEvidence>[4]) =>
        db.$transaction((tx) =>
          submitEvidence(tx, actor, env, assignmentId, input),
        );
      return {
        attemptId: attempt.id,
        reserve: () =>
          command({
            ...scope,
            attemptId: attempt.id,
            action: "reserve",
            bytes: image.length,
            contentType: "image/png",
          }),
        submit: (assetId: string) =>
          command({
            ...scope,
            attemptId: attempt.id,
            action: "submit",
            assetId,
          }),
      };
    }),
  );

  // Lower the current quota. Four admitted owners still share exactly three
  // slots under the original ceiling, including unrelated file usage.
  await db.plan.update({
    where: { id: planId },
    data: { storageLimitBytes: BigInt(baseline) },
  });
  const results = await Promise.allSettled(
    clients.map(async (client) => ({
      client,
      id: (await client.reserve()).id,
    })),
  );
  expect(results.filter((r) => r.status === "rejected")).toMatchObject([
    { reason: { code: "STORAGE_LIMIT" } },
  ]);
  const accepted = results.flatMap((r) =>
    r.status === "fulfilled" ? [r.value] : [],
  );
  const [expired, first, second] = accepted;
  if (!expired || !first || !second)
    throw Error("Expected three accepted reservations");
  expect(await usage()).toBe(baseline + 3 * reservation);
  for (const { id } of accepted) objects.set(assetKey(id), image);
  await Promise.all(
    accepted.flatMap(({ client, id }) => [
      client.submit(id),
      client.submit(id),
    ]),
  );
  expect(await usage()).toBe(baseline + 3 * reservation);
  const ids = accepted.map((row) => row.id);
  const events = (action: string, targets = ids) =>
    db.auditEvent.count({
      where: { organizationId, action, targetId: { in: targets } },
    });
  expect(await events("evidence.submitted")).toBe(3);

  // Lose one object deletion while another worker owns a different row.
  const past = new Date(Date.now() - 10000);
  await db.privateAsset.update({
    where: { id: expired.id },
    data: { expiresAt: past },
  });
  blockedDeletes.add(assetKey(expired.id));
  const reconcile = () => processAssets(db, env);
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PrivateAsset" WHERE id=${first.id} FOR UPDATE`;
    await reconcile();
    expect(
      await tx.privateAsset.findUnique({ where: { id: first.id } }),
    ).toMatchObject({ state: "scanning" });
    expect(
      await tx.privateAsset.findUnique({ where: { id: second.id } }),
    ).toMatchObject({ state: "ready" });
  });
  expect(
    await db.privateAsset.findUnique({ where: { id: expired.id } }),
  ).toMatchObject({ expiresAt: past });
  const cleanSize = objects.get(assetKey(second.id, true))?.length;
  if (!cleanSize) throw Error("Missing validated image");
  expect(await usage()).toBe(baseline + 2 * reservation + cleanSize);
  blockedDeletes.clear();
  await Promise.all([reconcile(), reconcile()]);
  expect(await usage()).toBe(baseline + 2 * cleanSize);
  expect(await events("asset.validated")).toBe(2);
  expect(await events("evidence.expired")).toBe(1);
  const snapshots = await db.browserSignal.findMany({
    where: {
      organizationId,
      attemptId: { in: clients.map((c) => c.attemptId) },
      kind: "snapshot",
    },
  });
  expect(snapshots.map((s) => s.attemptId).sort()).toEqual(
    [first.client.attemptId, second.client.attemptId].sort(),
  );

  // Simulate replay during the signed upload window, then advance its age.
  objects.set(assetKey(first.id), image);
  await db.privateAsset.update({
    where: { id: first.id },
    data: { createdAt: new Date(Date.now() - 360000) },
  });
  await reconcile();
  expect(objects.has(assetKey(first.id))).toBe(false);
  expect(objects.has(assetKey(first.id, true))).toBe(true);
  expect(await usage()).toBe(baseline + 2 * cleanSize);

  blockedDeletes.add(assetKey(first.id, true));
  await db.privateAsset.updateMany({
    where: { id: { in: ids } },
    data: { expiresAt: past },
  });
  await Promise.all([reconcile(), reconcile()]);
  expect(await usage()).toBe(baseline + cleanSize);
  blockedDeletes.clear();
  await Promise.all([reconcile(), reconcile()]);
  expect(await usage()).toBe(baseline);
  for (const id of ids) {
    expect(objects.has(assetKey(id))).toBe(false);
    expect(objects.has(assetKey(id, true))).toBe(false);
  }
  for (const signal of snapshots)
    expect(await events("evidence.expired", [signal.id])).toBe(1);
}
