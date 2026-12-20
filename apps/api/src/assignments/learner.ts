import type { Environment } from "../config.js";
import type { z } from "zod";
import {
  draftSettings,
  examReceipt,
  learnerAssignment,
  learnerInstructions,
  type myAssignmentsQuery,
} from "@proctara/contracts";
import { workspace, type Actor, type Tx } from "../identity/tenancy.js";
import { denied } from "../identity/errors.js";
import { finalize } from "./finalization.js";
import { latest, timing } from "./service.js";

export async function learnerScope(tx: Tx, actor: Actor) {
  const member = await workspace(tx, actor, actor.activeOrganizationId);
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
async function recipient(tx: Tx, actor: Actor, id: string) {
  const scope = await learnerScope(tx, actor);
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
  let row = await recipient(tx, actor, id);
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
    row = await recipient(tx, actor, id);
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
  outcome: string | null;
}) {
  if (!row.finishedAt || !row.gradingRequiredAt)
    throw Error("Submission handoff unavailable");
  return examReceipt.parse({
    grading: "pending",
    release: "unreleased",
    state: "submitted",
    id: row.id,
    number: row.number,
    finishedAt: row.finishedAt.toISOString(),
    outcome: row.outcome,
  });
}
