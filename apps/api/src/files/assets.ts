import { z } from "zod";
import type { Environment } from "../config.js";
import { workspace, audit, type Tx, type Actor } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { unlimitedExamStorage } from "../identity/entitlements.js";
import { storage } from "./storage.js";
// Covers the 60-second evidence PUT grant and allows in-flight uploads to settle.
export const evidenceUploadWindowMs = 300000;
const image = z.strictObject({
  contentType: z.enum(["image/png", "image/jpeg"]),
  bytes: z
    .number()
    .int()
    .min(1)
    .max(5 * 1024 * 1024),
});
export const assetInput = z.union([
  image.extend({ purpose: z.enum(["logo", "avatar"]) }),
  image.extend({ purpose: z.literal("question"), draftId: z.uuid() }),
]);

async function requireDraft(
  tx: Tx,
  member: { role: string; id: string; organizationId: string },
  id: string | null,
  includeArchived = false,
) {
  if (
    !id ||
    member.role !== "instructor" ||
    !(await tx.assessmentDraft.findFirst({
      where: {
        id,
        organizationId: member.organizationId,
        ownerId: member.id,
        ...(includeArchived ? {} : { archivedAt: null }),
      },
      select: { id: true },
    }))
  )
    throw denied();
}

export function assetKey(id: string, clean = false) {
  return `${clean ? "validated" : "quarantine"}/${id}`;
}
export async function beginAsset(
  tx: Tx,
  a: Actor,
  env: Environment,
  input: z.infer<typeof assetInput>,
) {
  const m = await workspace(
    tx,
    a,
    a.activeOrganizationId,
    input.purpose === "logo",
  );
  if (input.purpose === "question") await requireDraft(tx, m, input.draftId);
  return reserveAsset(tx, a, env, m, input);
}
export async function reserveAsset(
  tx: Tx,
  a: Actor,
  env: Environment,
  m: Awaited<ReturnType<typeof workspace>>,
  input:
    | z.infer<typeof assetInput>
    | {
        purpose: "evidence";
        attemptId: string;
        bytes: number;
        contentType: "image/png" | "image/jpeg";
      }
    | {
        purpose: "answer";
        attemptId: string;
        position: number;
        fileName: string;
        contentType: string;
        bytes: number;
      },
) {
  const used = await tx.privateAsset.aggregate({
    where: {
      organizationId: m.organizationId,
      sourceId: null,
    },
    _sum: { bytes: true },
  });
  const reservedBytes =
    input.purpose === "evidence"
      ? 1048576
      : input.purpose === "answer" && input.contentType === "application/pdf"
        ? input.bytes
        : 5 * 1024 * 1024;
  const limit = m.organization.plan.storageLimitBytes;
  const projected = BigInt(used._sum.bytes ?? 0) + BigInt(reservedBytes);
  if (limit !== null && projected > limit) {
    // The caller holds the workspace quota lock and has authorized the
    // attempt. Only its own uploads can use a higher admission ceiling.
    const attempt =
      input.purpose === "answer" || input.purpose === "evidence"
        ? await tx.examAttempt.findFirst({
            where: {
              id: input.attemptId,
              organizationId: m.organizationId,
              membershipId: m.id,
              finishedAt: null,
              deadline: { gt: new Date() },
            },
            select: { admissionStorageLimitBytes: true },
          })
        : null;
    const admitted = attempt?.admissionStorageLimitBytes;
    if (
      admitted == null ||
      (admitted !== unlimitedExamStorage && projected > admitted)
    )
      throw new IdentityError(
        409,
        "STORAGE_LIMIT",
        "The organization has reached its storage limit.",
      );
  }
  const pending = await tx.privateAsset.count({
    where: {
      organizationId: m.organizationId,
      ownerId: a.user.id,
      purpose: input.purpose === "evidence" ? "evidence" : { not: "evidence" },
      state:
        input.purpose === "answer" || input.purpose === "evidence"
          ? { in: ["pending", "scanning"] }
          : { not: "ready" },
      sourceId: null,
      copies: { none: {} },
    },
  });
  if (pending >= 3)
    throw new IdentityError(
      429,
      "UPLOAD_LIMIT",
      "Finish pending uploads before starting another.",
    );
  const store = storage(env);
  try {
    const row = await tx.privateAsset.create({
      data: {
        ...input,
        bytes: reservedBytes,
        uploadBytes: input.bytes,
        ownerId: a.user.id,
        organizationId: m.organizationId,
        expiresAt: new Date(
          Date.now() +
            (input.purpose === "evidence" ? evidenceUploadWindowMs : 3600000),
        ),
      },
    });
    return {
      id: row.id,
      url: await store.upload(
        assetKey(row.id),
        input.contentType,
        input.bytes,
        input.purpose === "evidence" ? 60 : 300,
      ),
    };
  } finally {
    store.close();
  }
}
export async function assetStatus(
  tx: Tx,
  a: Actor,
  env: Environment,
  id: string,
  submit = false,
) {
  const m = await workspace(tx, a, a.activeOrganizationId);
  const row = await tx.privateAsset.findFirst({
    where: { id, organizationId: m.organizationId },
  });
  if (
    !row ||
    row.purpose === "evidence" ||
    row.purpose === "answer" ||
    (row.purpose !== "logo" && row.ownerId !== a.user.id)
  )
    throw denied();
  if (row.purpose === "question") {
    await requireDraft(tx, m, row.draftId, row.published && !submit);
    if (!row.attached && row.expiresAt <= new Date()) throw denied();
  }
  if (submit) {
    if (
      row.ownerId !== a.user.id ||
      (row.purpose === "logo" && m.role !== "admin")
    )
      throw denied();
    if (row.state === "pending" && row.expiresAt > new Date()) {
      await tx.privateAsset.update({
        where: { id },
        data: { state: "scanning" },
      });
      await audit(tx, a.user.id, m.organizationId, "asset.submitted", id);
      return { id, state: "scanning", url: null };
    }
  }
  if (row.state !== "ready") return { id, state: row.state, url: null };
  const store = storage(env);
  try {
    return {
      id,
      state: row.state,
      url: await store.download(assetKey(row.sourceId ?? id, true)),
    };
  } finally {
    store.close();
  }
}
export async function currentAssets(tx: Tx, a: Actor, env: Environment) {
  const m = await workspace(tx, a, a.activeOrganizationId);
  const rows = await tx.privateAsset.findMany({
    where: {
      organizationId: m.organizationId,
      state: "ready",
      OR: [{ purpose: "logo" }, { purpose: "avatar", ownerId: a.user.id }],
    },
    orderBy: { createdAt: "desc" },
    take: 2,
    select: { id: true, purpose: true },
  });
  return Promise.all(
    rows.map(async (row) => ({
      ...(await assetStatus(tx, a, env, row.id)),
      purpose: row.purpose,
    })),
  );
}
export async function deleteAsset(tx: Tx, a: Actor, id: string) {
  const m = await workspace(tx, a, a.activeOrganizationId);
  const row = await tx.privateAsset.findFirst({
    where: { id, organizationId: m.organizationId },
  });
  if (
    !row ||
    row.purpose === "evidence" ||
    row.purpose === "answer" ||
    row.purpose === "question" ||
    (row.purpose === "logo" ? m.role !== "admin" : row.ownerId !== a.user.id)
  )
    throw denied();
  await tx.privateAsset.update({
    where: { id },
    data: {
      state: "deleted",
      expiresAt: new Date(
        Math.max(Date.now() + 300000, row.expiresAt.getTime()),
      ),
    },
  });
  await audit(tx, a.user.id, m.organizationId, "asset.removed", id);
  return { id };
}
