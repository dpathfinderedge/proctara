import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import sharp from "sharp";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision } from "../src/identity/tenancy.js";
import {
  beginAsset,
  assetStatus,
  deleteAsset,
  assetKey,
} from "../src/files/assets.js";
import { processAssets } from "../src/files/worker.js";
const objects = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../src/files/storage.js", () => ({
  storage: () => ({
    upload: async () => "https://storage.example.test/upload",
    download: async () => "https://storage.example.test/authorized",
    read: async (key: string, size: number) => {
      const b = objects.get(key);
      if (!b || b.length !== size) throw Error("Invalid size");
      return b;
    },
    write: async (key: string, b: Buffer) => {
      objects.set(key, b);
    },
    remove: async (key: string) => {
      objects.delete(key);
    },
    close: () => {},
  }),
}));
vi.mock("../src/files/scanner.js", () => ({ scanImage: async () => {} }));
test("private assets enforce concurrent quotas, tenant access, validation and cleanup", async () => {
  const env = { ...readEnvironment(), CLAMAV_HOST: "test-boundary" };
  if (env.APP_ENV !== "test") throw Error("Use isolated test services.");
  const deps = services(env),
    db = deps.db;
  try {
    async function owner() {
      const id = randomUUID();
      await db.user.create({
        data: {
          id,
          name: "Asset test",
          email: id + "@example.test",
          emailVerified: true,
        },
      });
      await db.session.create({
        data: {
          id,
          userId: id,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      const org = await db.$transaction(async (tx) =>
        provision(
          tx,
          await principal(tx, id),
          "Asset organization",
          randomUUID(),
        ),
      );
      return { org, actor: await principal(db, id) };
    }
    const a = await owner(),
      b = await owner();
    const plan = await db.plan.create({
      data: { id: randomUUID(), storageLimitBytes: 5242880n },
    });
    await db.organization.update({
      where: { id: a.org.id },
      data: { planId: plan.id },
    });
    const image = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "#3344aa" },
    })
      .png()
      .toBuffer();
    const input = {
      purpose: "logo" as const,
      contentType: "image/png" as const,
      bytes: image.length,
    };
    const results = await Promise.allSettled(
      [1, 2].map(() =>
        db.$transaction((tx) => beginAsset(tx, a.actor, env, input)),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "STORAGE_LIMIT" },
    });
    const row = await db.privateAsset.findFirstOrThrow({
      where: { organizationId: a.org.id },
    });
    expect(
      await db.$transaction((tx) => assetStatus(tx, a.actor, env, row.id)),
    ).toMatchObject({ state: "pending", url: null });
    await expect(
      db.$transaction((tx) => assetStatus(tx, b.actor, env, row.id)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    objects.set(assetKey(row.id), image);
    await db.$transaction((tx) => assetStatus(tx, a.actor, env, row.id, true));
    await processAssets(db, env);
    expect(
      await db.$transaction((tx) => assetStatus(tx, a.actor, env, row.id)),
    ).toMatchObject({
      state: "ready",
      url: "https://storage.example.test/authorized",
    });
    expect(objects.has(assetKey(row.id, true))).toBe(true);
    await db.$transaction((tx) => deleteAsset(tx, a.actor, row.id));
    expect(
      await db.$transaction((tx) => assetStatus(tx, a.actor, env, row.id)),
    ).toMatchObject({ state: "deleted", url: null });
    await db.privateAsset.update({
      where: { id: row.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.size).toBe(0);
    const bad = await db.$transaction((tx) =>
      beginAsset(tx, a.actor, env, { ...input, bytes: 4 }),
    );
    objects.set(assetKey(bad.id), Buffer.from("oops"));
    await db.$transaction((tx) => assetStatus(tx, a.actor, env, bad.id, true));
    await processAssets(db, env);
    expect(
      await db.$transaction((tx) => assetStatus(tx, a.actor, env, bad.id)),
    ).toMatchObject({ state: "rejected", url: null });
  } finally {
    await deps.close();
  }
}, 30000);
