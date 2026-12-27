import type { Environment } from "../config.js";
import type { z } from "zod";
import {
  draftSettings,
  examReceipt,
  learnerAssignment,
  learnerInstructions,
  type myAssignmentsQuery,
} from "@proctara/contracts";
import {
  readWorkspace,
  workspace,
  type Actor,
  type Tx,
} from "../identity/tenancy.js";
import { denied } from "../identity/errors.js";
import { finalize } from "./finalization.js";
import { latest, timing } from "./service.js";

export async function learnerScope(tx: Tx, actor: Actor) {
  return learner(await workspace(tx, actor, actor.activeOrganizationId));
}

function learner(member: Awaited<ReturnType<typeof readWorkspace>>) {
  if (member.role !== "learner" || member.removedAt) throw denied();
  return {
    organizationId: member.organizationId,
    membershipId: member.id,
    removedAt: null,
  };
}

// Keep grading configuration, question bodies and the surrounding roster out of the projection.
const selection = {
  accommodations: latest,
  attempts: {
    orderBy: { number: "desc" },
    take: 1,
    select: {
      id: true,
      number: true,
      revision: true,
      captureIntervalSeconds: true,
      retentionHours: true,
      deadline: true,
      finishedAt: true,
      gradingRequiredAt: true,
      grade: { select: { finalizedAt: true, releasedAt: true } },
      outcome: true,
    },
  },
  assignment: {
    select: {
      id: true,
      version: { select: { number: true, settings: true } },
      startsAt: true,
      endsAt: true,
      attemptLimit: true,
      closedAt: true,
      cancelledAt: true,
    },
  },
} as const;
type LearnerScope = ReturnType<typeof learner>;
async function recipient(tx: Tx, scope: LearnerScope, id: string) {
  const row = await tx.assignmentRecipient.findFirst({
    where: { ...scope, assignmentId: id },
    select: {
      ...selection,
      cameraAlternative: true,
      assignment: {
        select: {
          ...selection.assignment.select,
          instructions: true,
          navigation: true,
          security: true,
          browserControls: true,
        },
      },
    },
  });
  if (!row) throw denied();
  return { ...row, scope };
}
type Saved = Awaited<ReturnType<typeof recipient>>;
type Summary = Pick<Saved, "accommodations" | "attempts"> & {
  assignment: Omit<
    Saved["assignment"],
    "instructions" | "navigation" | "security" | "browserControls"
  >;
};
function overview(row: Summary, now: Date) {
  const a = row.assignment;
  const { title, durationMinutes } = draftSettings.parse(a.version.settings);
  const { deadline, extraMinutes } = timing(
    row.accommodations[0],
    a.endsAt.toISOString(),
  );
  const last = row.attempts[0];
  const active = last && !last.finishedAt && last.deadline > now;
  return learnerAssignment.parse({
    used: last?.number ?? 0,
    current: active
      ? { deadline: last.deadline.toISOString(), revision: last.revision }
      : null,
    receipt: last?.finishedAt ? receipt(last) : null,
    id: a.id,
    title,
    versionNumber: a.version.number,
    startsAt: a.startsAt.toISOString(),
    deadline,
    durationMinutes: durationMinutes + extraMinutes,
    attemptLimit: a.attemptLimit,
    window: a.cancelledAt
      ? "cancelled"
      : a.closedAt || Date.parse(deadline) <= now.getTime()
        ? "closed"
        : a.startsAt > now
          ? "upcoming"
          : "available",
  });
}
export async function instructions(
  tx: Tx,
  actor: Actor,
  id: string,
  env?: Environment,
) {
  return scopedInstructions(tx, await learnerScope(tx, actor), id, env);
}

export async function examContext(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
  access: "attempt" | "storage",
  env?: Environment,
) {
  const organizationId = actor.activeOrganizationId;
  if (!organizationId) throw denied();
  // Keep eligibility and instructor closure ordered with commands, but allow
  // different learners to work together. Storage reservations need the
  // exclusive quota lock up front to avoid concurrent lock upgrades.
  if (access === "attempt")
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR SHARE`;
  const member =
    access === "storage"
      ? await workspace(tx, actor, organizationId)
      : await readWorkspace(tx, actor, organizationId);
  const scope = learner(member);
  const { membershipId } = scope;
  // The recipient exists even before the first attempt. Lock it first so
  // simultaneous starts cannot both observe an empty attempt history.
  await tx.$queryRaw`SELECT "membershipId" FROM "AssignmentRecipient"
    WHERE "organizationId"=${organizationId} AND "assignmentId"=${assignmentId}
    AND "membershipId"=${membershipId} AND "removedAt" IS NULL FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "ExamAttempt" WHERE "organizationId"=${organizationId}
    AND "assignmentId"=${assignmentId} AND "membershipId"=${membershipId}
    AND "finishedAt" IS NULL FOR UPDATE`;
  return {
    organizationId,
    membershipId,
    organization: member.organization,
    info: await scopedInstructions(tx, scope, assignmentId, env),
  };
}

async function scopedInstructions(
  tx: Tx,
  scope: LearnerScope,
  id: string,
  env?: Environment,
) {
  let row = await recipient(tx, scope, id);
  const now = new Date();
  const latestAttempt = row.attempts[0];
  // A delayed worker must never result in a speculative receipt.
  if (
    latestAttempt &&
    !latestAttempt.finishedAt &&
    latestAttempt.deadline <= now
  ) {
    const { membershipId, organizationId } = row.scope;
    await finalize(
      tx,
      { kind: "expired", membershipId, organizationId, assignmentId: id },
      now,
    );
    row = await recipient(tx, scope, id);
  }
  const { instructions, navigation, security, version } = row.assignment;
  return learnerInstructions.parse({
    ...overview(row, now),
    ...(security === "webcam" &&
    row.cameraAlternative !== "approved" &&
    row.cameraAlternative !== "requested" &&
    env &&
    ["development", "test"].includes(env.APP_ENV)
      ? {
          capturePolicy:
            latestAttempt &&
            !latestAttempt.finishedAt &&
            latestAttempt.deadline > now
              ? {
                  intervalSeconds: latestAttempt.captureIntervalSeconds,
                  retentionHours: latestAttempt.retentionHours,
                }
              : {
                  intervalSeconds: env.WEBCAM_INTERVAL_SECONDS,
                  retentionHours: env.EVIDENCE_RETENTION_HOURS,
                },
        }
      : {}),
    instructions,
    navigation,
    security:
      security === "webcam" && row.cameraAlternative === "approved"
        ? "browser"
        : security,
    ...(row.cameraAlternative
      ? { cameraAlternative: row.cameraAlternative }
      : {}),
    browserControls: row.assignment.browserControls,
    assessmentInstructions: draftSettings.parse(version.settings).instructions,
    serverTime: now.toISOString(),
  });
}
export async function mine(
  tx: Tx,
  actor: Actor,
  query: z.infer<typeof myAssignmentsQuery>,
) {
  const scope = await learnerScope(tx, actor);
  const now = new Date();
  const open = { closedAt: null, cancelledAt: null };
  // Extensions only increase. An open personal window must survive the general deadline.
  const unexpired = {
    OR: [
      { assignment: { endsAt: { gt: now } } },
      { accommodations: { some: { deadline: { gt: now } } } },
    ],
  };
  const filter =
    query.window === "past"
      ? { NOT: { assignment: open, ...unexpired } }
      : {
          assignment: {
            ...open,
            startsAt: query.window === "available" ? { lte: now } : { gt: now },
          },
          ...unexpired,
        };
  const size = 15;
  const rows = await tx.assignmentRecipient.findMany({
    where: { ...scope, ...filter },
    ...(query.after
      ? {
          cursor: {
            assignmentId_membershipId: {
              assignmentId: query.after,
              membershipId: scope.membershipId,
            },
          },
          skip: 1,
        }
      : {}),
    orderBy: [
      { assignment: { startsAt: query.window === "past" ? "desc" : "asc" } },
      { assignmentId: "asc" },
    ],
    take: size + 1,
    select: selection,
  });
  return {
    items: rows.slice(0, size).map((row) => overview(row, now)),
    next: rows.length > size ? rows[size - 1]?.assignment.id : null,
  };
}

export function receipt(row: {
  id: string;
  number: number;
  finishedAt: Date | null;
  gradingRequiredAt: Date | null;
  grade: { finalizedAt: Date | null; releasedAt: Date | null } | null;
  outcome: string | null;
}) {
  if (!row.finishedAt || !row.gradingRequiredAt)
    throw Error("Submission handoff unavailable");
  return examReceipt.parse({
    grading: row.grade?.finalizedAt ? "complete" : "pending",
    release: row.grade?.releasedAt ? "released" : "unreleased",
    state: "submitted",
    id: row.id,
    number: row.number,
    finishedAt: row.finishedAt.toISOString(),
    outcome: row.outcome,
  });
}
