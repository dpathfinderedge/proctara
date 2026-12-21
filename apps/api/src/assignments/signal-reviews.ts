import type { z } from "zod";
import {
  signalReview,
  signalHistory,
  signalTimeline,
  type signalQuery,
  type historyQuery,
  type reviewSignalInput,
} from "@proctara/contracts";
import { author, readAuthor } from "../assessments/drafts.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { canMonitor } from "../identity/entitlements.js";
import { denied, IdentityError } from "../identity/errors.js";

const limit = 10;
const fields = {
  id: true,
  signalId: true,
  createdAt: true,
  revision: true,
  decision: true,
  note: true,
};
function present(row: {
  id: string;
  signalId: string;
  createdAt: Date;
  revision: number;
  decision: string;
  note: string;
}) {
  return signalReview.parse({ ...row, createdAt: row.createdAt.toISOString() });
}
export async function signalAccess(tx: Tx, actor: Actor, assignmentId: string) {
  return signalScope(await author(tx, actor), assignmentId);
}
export async function readSignalAccess(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
) {
  return signalScope(await readAuthor(tx, actor), assignmentId);
}
function signalScope(
  { scope, org }: Awaited<ReturnType<typeof author>>,
  assignmentId: string,
) {
  const { organizationId } = scope;
  const assignment = {
    id: assignmentId,
    organizationId,
    security: { in: ["browser", "webcam"] },
    version: { draft: scope },
  };
  const where = {
    organizationId,
    attempt: {
      organizationId,
      assignmentId,
      ...(canMonitor(org.plan) ? {} : { finishedAt: { not: null } }),
      recipient: { removedAt: null, assignment },
    },
  };
  return { scope, where, assignment };
}
export async function timeline(
  tx: Tx,
  actor: Actor,
  id: string,
  { membershipId, after }: z.infer<typeof signalQuery>,
) {
  const { scope, where, assignment } = await readSignalAccess(tx, actor, id);
  const recipient = await tx.assignmentRecipient.findFirst({
    where: {
      organizationId: scope.organizationId,
      membershipId,
      assignmentId: id,
      removedAt: null,
      assignment,
    },
    select: { membershipId: true },
  });
  if (!recipient) throw denied();
  const filter = { ...where, attempt: { ...where.attempt, membershipId } };
  if (
    after &&
    !(await tx.browserSignal.findFirst({
      where: { ...filter, id: after },
      select: { id: true },
    }))
  )
    throw denied();
  const rows = await tx.browserSignal.findMany({
    where: filter,
    orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    select: {
      id: true,
      recordedAt: true,
      kind: true,
      evidence: { select: { expiresAt: true } },
      attempt: { select: { number: true } },
      reviews: { select: fields, orderBy: { revision: "desc" }, take: 1 },
    },
  });
  return signalTimeline.parse({
    items: rows.slice(0, limit).map((r) => ({
      id: r.id,
      recordedAt: r.recordedAt.toISOString(),
      attempt: r.attempt.number,
      kind: r.kind,
      ...(r.evidence && r.evidence.expiresAt > new Date()
        ? { evidenceExpiresAt: r.evidence.expiresAt.toISOString() }
        : {}),
      latest: r.reviews[0] ? present(r.reviews[0]) : null,
    })),
    next: rows.length > limit ? rows[limit - 1]?.id : null,
  });
}

export async function history(
  tx: Tx,
  actor: Actor,
  id: string,
  { signalId, after }: z.infer<typeof historyQuery>,
) {
  const { where, scope } = await readSignalAccess(tx, actor, id);
  if (
    !(await tx.browserSignal.findFirst({
      where: { ...where, id: signalId },
      select: { id: true },
    }))
  )
    throw denied();
  const filter = { organizationId: scope.organizationId, signalId };
  if (
    after &&
    !(await tx.signalReview.findFirst({
      where: { ...filter, id: after },
      select: { id: true },
    }))
  )
    throw denied();
  const rows = await tx.signalReview.findMany({
    where: filter,
    orderBy: { revision: "desc" },
    take: limit + 1,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    select: fields,
  });
  return signalHistory.parse({
    items: rows.slice(0, limit).map(present),
    next: rows.length > limit ? rows[limit - 1]?.id : null,
  });
}

export async function reviewSignal(
  tx: Tx,
  actor: Actor,
  id: string,
  input: z.infer<typeof reviewSignalInput>,
) {
  const { scope, where } = await signalAccess(tx, actor, id);
  const { organizationId, ownerId } = scope;
  const { signalId, revision, decision, note } = input;
  if (
    !(await tx.browserSignal.findFirst({
      where: { ...where, id: signalId },
      select: { id: true },
    }))
  )
    throw denied();
  // Serialize decisions on this signal only, independent of exam answer saves.
  await tx.$queryRaw`SELECT id FROM "BrowserSignal" WHERE id=${signalId} AND "organizationId"=${organizationId} FOR UPDATE`;
  const latest = await tx.signalReview.findFirst({
    where: { organizationId, signalId },
    orderBy: { revision: "desc" },
    select: fields,
  });
  if ((latest?.revision ?? 0) !== revision) {
    if (
      latest?.revision === revision + 1 &&
      latest.decision === decision &&
      latest.note === note
    )
      return present(latest);
    throw new IdentityError(
      409,
      "REVIEW_CHANGED",
      "Another review was saved. Refresh the timeline before saving again.",
    );
  }
  const row = await tx.signalReview.create({
    data: {
      organizationId,
      signalId,
      reviewerId: ownerId,
      revision: revision + 1,
      decision,
      note,
    },
    select: fields,
  });
  await audit(tx, actor.user.id, organizationId, "signal.reviewed", row.id);
  return present(row);
}
