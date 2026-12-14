import { duplicateDraft } from "../src/assessments/drafts.js";
import { publish } from "../src/assessments/versions.js";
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
import {
  createDraft,
  changeDraft,
  readQuestions,
} from "../src/assessments/drafts.js";
import { currentAssets, assetInput } from "../src/files/assets.js";
import { processAssets } from "../src/files/worker.js";
const objects = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../src/files/storage.js", () => ({
  storage: () => ({
    upload: async () => "https://storage.example.test/upload",
    download: async (key: string) => {
      if (!objects.has(key)) throw Error("Missing validated image");
      return "https://storage.example.test/authorized";
    },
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
    await db.plan.update({
      where: { id: plan.id },
      data: { storageLimitBytes: 40n * 1024n * 1024n, assessmentLimit: 3 },
    });
    const teacher = { ...b.actor, activeOrganizationId: a.org.id };
    await db.membership.create({
      data: {
        organizationId: a.org.id,
        userId: teacher.user.id,
        role: "instructor",
      },
    });
    const draft = await db.$transaction((tx) =>
      createDraft(tx, teacher, "Illustrated"),
    );
    const other = await db.$transaction((tx) =>
      createDraft(tx, teacher, "Other draft"),
    );
    const request = {
      ...input,
      purpose: "question" as const,
      draftId: draft.id,
    };
    expect(assetInput.safeParse({ ...input, draftId: draft.id }).success).toBe(
      false,
    );
    await expect(
      db.$transaction((tx) => beginAsset(tx, a.actor, env, request)),
    ).rejects.toMatchObject({ status: 403 });
    const reserve = () =>
      db.$transaction((tx) => beginAsset(tx, teacher, env, request));
    const first = await reserve(),
      second = await reserve(),
      abandoned = await reserve();
    const save = (revision: number, ids: string[], id = draft.id) =>
      db.$transaction((tx) =>
        changeDraft(tx, teacher, id, {
          action: "questions",
          input: {
            revision,
            questions: ids.map((id) => ({
              type: "written",
              prompt: "Explain the diagram",
              required: true,
              marks: 2,
              image: { id, alt: "Diagram" },
            })),
          },
        }),
      );
    await expect(save(1, [first.id])).rejects.toMatchObject({
      code: "IMAGE_UNAVAILABLE",
    });
    for (const item of [first, second, abandoned]) {
      objects.set(assetKey(item.id), image);
      await db.$transaction((tx) =>
        assetStatus(tx, teacher, env, item.id, true),
      );
    }
    await processAssets(db, env);
    await expect(
      db.$transaction((tx) => assetStatus(tx, teacher, env, first.id)),
    ).resolves.toMatchObject({ state: "ready", url: expect.any(String) });
    for (const actor of [a.actor, b.actor])
      await expect(
        db.$transaction((tx) => assetStatus(tx, actor, env, first.id)),
      ).rejects.toMatchObject({ status: 403 });
    await expect(
      db.$transaction((tx) => currentAssets(tx, teacher, env)),
    ).resolves.toEqual([]);
    await expect(
      db.$transaction((tx) => deleteAsset(tx, teacher, first.id)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(save(1, [first.id], other.id)).rejects.toMatchObject({
      code: "IMAGE_UNAVAILABLE",
    });
    await save(1, [first.id, first.id, second.id]);
    await save(2, [first.id]);
    await expect(
      db.$transaction((tx) => readQuestions(tx, teacher, draft.id)),
    ).resolves.toMatchObject({
      questions: [{ image: { id: first.id, alt: "Diagram" } }],
    });
    await db.privateAsset.updateMany({
      where: { draftId: draft.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.has(assetKey(first.id, true))).toBe(true);
    for (const item of [second, abandoned])
      expect(objects.has(assetKey(item.id, true))).toBe(false);
    const clone = await db.$transaction((tx) =>
      duplicateDraft(tx, teacher, draft.id, {
        title: "Diagram copy",
        revision: 3,
      }),
    );
    const cloneSheet = await db.$transaction((tx) =>
      readQuestions(tx, teacher, clone.id),
    );
    const alias = cloneSheet.questions[0]?.image;
    if (!alias) throw Error("Missing copied image");
    expect(alias.alt).toBe("Diagram");
    expect(alias.id).not.toBe(first.id);
    await expect(save(1, [first.id], clone.id)).rejects.toMatchObject({
      code: "IMAGE_UNAVAILABLE",
    });
    await db.$transaction((tx) =>
      changeDraft(tx, teacher, draft.id, { action: "delete", revision: 3 }),
    );
    await db.privateAsset.update({
      where: { id: first.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.has(assetKey(first.id, true))).toBe(true);
    await expect(
      db.$transaction((tx) => assetStatus(tx, teacher, env, alias.id)),
    ).resolves.toMatchObject({ state: "ready", url: expect.any(String) });
    const again = await db.$transaction((tx) =>
      duplicateDraft(tx, teacher, clone.id, {
        title: "Another copy",
        revision: 1,
      }),
    );
    const refs = await db.privateAsset.findMany({
      where: { sourceId: first.id },
    });
    expect(refs).toHaveLength(2);
    for (const item of [clone, again]) {
      await db.$transaction((tx) =>
        changeDraft(tx, teacher, item.id, { action: "delete", revision: 1 }),
      );
      await db.privateAsset.updateMany({
        where: { id: { in: refs.map((ref) => ref.id) }, state: "deleted" },
        data: { expiresAt: new Date(0) },
      });
      await processAssets(db, env);
      expect(objects.has(assetKey(first.id, true))).toBe(true);
    }
    await processAssets(db, env);
    expect(objects.has(assetKey(first.id, true))).toBe(false);
    const pinned = await db.$transaction((tx) =>
      beginAsset(tx, teacher, env, { ...request, draftId: other.id }),
    );
    objects.set(assetKey(pinned.id), image);
    await db.$transaction((tx) =>
      assetStatus(tx, teacher, env, pinned.id, true),
    );
    await processAssets(db, env);
    await save(1, [pinned.id], other.id);
    await db.$transaction((tx) => publish(tx, teacher, other.id, 2));
    await save(2, [], other.id);
    await db.$transaction((tx) =>
      changeDraft(tx, teacher, other.id, { action: "archive", revision: 3 }),
    );
    await db.privateAsset.update({
      where: { id: pinned.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.has(assetKey(pinned.id, true))).toBe(true);
    await expect(
      db.$transaction((tx) => assetStatus(tx, teacher, env, pinned.id)),
    ).resolves.toMatchObject({ state: "ready", url: expect.any(String) });
    await expect(
      db.privateAsset.delete({ where: { id: pinned.id } }),
    ).rejects.toThrow(/immutable/);
  } finally {
    await deps.close();
  }
}, 30000);
