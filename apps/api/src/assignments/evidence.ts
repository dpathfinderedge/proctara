import type { z } from "zod";
import type { evidenceCommand } from "@proctara/contracts";
import type { Environment } from "../config.js";
import { workspace, audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { assetKey, reserveAsset } from "../files/assets.js";
import { storage } from "../files/storage.js";
import { signalAccess } from "./signal-reviews.js";

export async function submitEvidence(
  tx: Tx,
  actor: Actor,
  env: Environment,
  assignmentId: string,
  input: z.infer<typeof evidenceCommand>,
) {
  if (
    !["development", "test"].includes(env.APP_ENV) ||
    actor.user.id !== input.expectedUserId
  )
    throw denied();
  const member = await workspace(tx, actor, actor.activeOrganizationId);
  if (member.role !== "learner" || member.removedAt) throw denied();
  const { organizationId } = member;
  const { attemptId } = input;
  await tx.$queryRaw`SELECT id FROM "ExamAttempt" WHERE id=${attemptId} AND "organizationId"=${organizationId} AND "membershipId"=${member.id} FOR UPDATE`;
  const active = await tx.examAttempt.findFirst({
    where: {
      id: attemptId,
      organizationId,
      assignmentId,
      membershipId: member.id,
      evidenceEnabled: true,
      sessionId: actor.id,
      clientId: input.clientId,
      finishedAt: null,
      deadline: { gt: new Date() },
      recipient: {
        removedAt: null,
        OR: [{ cameraAlternative: null }, { cameraAlternative: "declined" }],
        assignment: { security: "webcam", closedAt: null, cancelledAt: null },
      },
    },
    select: { id: true, captureIntervalSeconds: true, retentionHours: true },
  });
  if (!active) throw denied();
  const scope = {
    organizationId,
    ownerId: actor.user.id,
    attemptId,
    purpose: "evidence",
  };
  if (input.action === "reserve") {
    const interval = active.captureIntervalSeconds * 1000;
    const now = Date.now();
    const recent = await tx.privateAsset.findFirst({
      where: { ...scope, createdAt: { gt: new Date(now - interval) } },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    if (recent)
      throw new IdentityError(
        429,
        "EVIDENCE_INTERVAL",
        "Wait before submitting another image.",
        Math.ceil((recent.createdAt.getTime() + interval - now) / 1000),
      );
    return reserveAsset(tx, actor, env, member, {
      purpose: "evidence",
      attemptId,
      bytes: input.bytes,
      contentType: input.contentType,
    });
  }
  const row = await tx.privateAsset.findFirst({
    where: { ...scope, id: input.assetId, expiresAt: { gt: new Date() } },
    select: { id: true, state: true, createdAt: true },
  });
  if (!row || !["pending", "scanning", "ready"].includes(row.state))
    throw denied();
  if (row.state === "pending") {
    await tx.privateAsset.update({
      where: { id: row.id, state: "pending" },
      data: {
        state: "scanning",
        expiresAt: new Date(+row.createdAt + active.retentionHours * 3600000),
      },
    });
    await audit(
      tx,
      actor.user.id,
      organizationId,
      "evidence.submitted",
      row.id,
    );
  }
  return { id: row.id, submitted: true };
}

export async function evidenceAccess(
  tx: Tx,
  actor: Actor,
  env: Environment,
  id: string,
  signalId: string,
) {
  if (!["development", "test"].includes(env.APP_ENV)) throw denied();
  const { where, scope } = await signalAccess(tx, actor, id);
  const asset = await tx.privateAsset.findFirst({
    where: {
      organizationId: scope.organizationId,
      purpose: "evidence",
      state: "ready",
      evidenceSignal: { ...where, id: signalId, kind: "snapshot" },
      attempt: {
        evidenceEnabled: true,
        recipient: {
          OR: [{ cameraAlternative: null }, { cameraAlternative: "declined" }],
          assignment: { security: "webcam" },
        },
      },
    },
    select: { id: true, expiresAt: true },
  });
  if (!asset) throw denied();
  await audit(
    tx,
    actor.user.id,
    scope.organizationId,
    "evidence.accessGranted",
    signalId,
  );
  const seconds = Math.min(
    30,
    Math.floor((+asset.expiresAt - Date.now()) / 1000) - 1,
  );
  if (seconds < 1) throw denied();
  const store = storage(env);
  try {
    return {
      url: await store.download(assetKey(asset.id, true), seconds),
      seconds,
    };
  } finally {
    store.close();
  }
}
