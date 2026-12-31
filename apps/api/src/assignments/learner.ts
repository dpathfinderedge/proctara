import type {
  AssessmentVersion,
  Assignment,
  ExamAttempt,
} from "../generated/prisma/client.js";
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
type LearnerScope = Awaited<ReturnType<typeof learnerScope>>;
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
  return row;
}
type Saved = Awaited<ReturnType<typeof recipient>>;
type Summary = Pick<Saved, "accommodations" | "attempts"> & {
  assignment: Omit<
    Saved["assignment"],
    "instructions" | "navigation" | "security" | "browserControls"
  >;
};
type Schedule = Pick<
  Assignment,
  "startsAt" | "endsAt" | "attemptLimit" | "cancelledAt" | "closedAt"
>;
type Rules = Pick<Assignment, "security" | "navigation" | "browserControls">;
type WindowAttempt = Pick<
  ExamAttempt,
  | "number"
  | "finishedAt"
  | "deadline"
  | "revision"
  | "captureIntervalSeconds"
  | "retentionHours"
>;

function eligibility(
  a: Schedule,
  accommodation: Summary["accommodations"][number] | undefined,
  last: WindowAttempt | undefined,
  durationMinutes: number,
  now: Date,
) {
  const { deadline, extraMinutes } = timing(
    accommodation,
    a.endsAt.toISOString(),
  );
  const active = last && !last.finishedAt && last.deadline > now;
  return {
    used: last?.number ?? 0,
    current: active
      ? { deadline: last.deadline.toISOString(), revision: last.revision }
      : null,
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
  };
}

function overview(row: Summary, now: Date) {
  const a = row.assignment;
  const { title, durationMinutes } = draftSettings.parse(a.version.settings);
  const last = row.attempts[0];
  return learnerAssignment.parse({
    ...eligibility(a, row.accommodations[0], last, durationMinutes, now),
    receipt: last?.finishedAt ? receipt(last) : null,
    id: a.id,
    title,
    versionNumber: a.version.number,
    startsAt: a.startsAt.toISOString(),
  });
}

const controls = learnerInstructions.pick({
  security: true,
  navigation: true,
  browserControls: true,
  capturePolicy: true,
  cameraAlternative: true,
});

function policy(
  a: Rules,
  cameraAlternative: string | null,
  last: WindowAttempt | undefined,
  now: Date,
  env?: Environment,
) {
  const capture =
    a.security === "webcam" &&
    cameraAlternative !== "approved" &&
    cameraAlternative !== "requested" &&
    env &&
    ["development", "test"].includes(env.APP_ENV);
  return controls.parse({
    security:
      a.security === "webcam" && cameraAlternative === "approved"
        ? "browser"
        : a.security,
    navigation: a.navigation,
    browserControls: a.browserControls,
    ...(cameraAlternative ? { cameraAlternative } : {}),
    ...(capture && env
      ? {
          capturePolicy:
            last && !last.finishedAt && last.deadline > now
              ? {
                  intervalSeconds: last.captureIntervalSeconds,
                  retentionHours: last.retentionHours,
                }
              : {
                  intervalSeconds: env.WEBCAM_INTERVAL_SECONDS,
                  retentionHours: env.EVIDENCE_RETENTION_HOURS,
                },
        }
      : {}),
  });
}

type Delivery = Schedule &
  Rules &
  Pick<AssessmentVersion, "draftId" | "settings" | "questions"> & {
    membershipId: string;
    cameraAlternative: string | null;
    revision: number | null;
    extraMinutes: number | null;
    deadline: Date | null;
  };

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
  const [available] =
    access === "attempt"
      ? await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "Organization" WHERE id=${organizationId} AND access='active' FOR SHARE`
      : await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM "Organization" WHERE id=${organizationId} AND access='active' FOR UPDATE`;
  if (!available) throw denied();
  // Check active learner membership after the workspace lock. The current
  // plan is needed only when admitting a new attempt or reserving storage.
  // Fetch the immutable version and latest accommodation with the recipient
  // lock. Exam commands never need the full instructions or grading projection.
  const [delivery] = await tx.$queryRaw<Delivery[]>`SELECT
    r."membershipId", r."cameraAlternative", a."startsAt", a."endsAt", a."attemptLimit",
    a."cancelledAt", a."closedAt", a.security, a.navigation, a."browserControls",
    v."draftId", v.settings, v.questions, c.revision, c."extraMinutes", c.deadline
    FROM "AssignmentRecipient" r
    JOIN "Membership" m ON m."organizationId"=r."organizationId" AND m.id=r."membershipId"
    JOIN "Assignment" a ON a."organizationId"=r."organizationId" AND a.id=r."assignmentId"
    JOIN "AssessmentVersion" v ON v."organizationId"=a."organizationId" AND v.id=a."versionId"
    LEFT JOIN LATERAL (
      SELECT revision, "extraMinutes", deadline FROM "Accommodation"
      WHERE "organizationId"=r."organizationId" AND "assignmentId"=r."assignmentId"
        AND "membershipId"=r."membershipId"
      ORDER BY revision DESC LIMIT 1
    ) c ON true
    WHERE r."organizationId"=${organizationId} AND r."assignmentId"=${assignmentId}
      AND r."removedAt" IS NULL AND m."userId"=${actor.user.id}
      AND m.active AND m.role='learner' AND m."removedAt" IS NULL
    FOR UPDATE OF r`;
  if (!delivery) throw denied();
  const { membershipId } = delivery;
  // A concurrent first start can commit while we wait for the recipient.
  // Read the attempt in a fresh statement after the lock has been acquired.
  const [last] = await tx.$queryRaw<ExamAttempt[]>`SELECT * FROM "ExamAttempt"
    WHERE "organizationId"=${organizationId} AND "assignmentId"=${assignmentId}
      AND "membershipId"=${membershipId}
    ORDER BY number DESC LIMIT 1 FOR UPDATE`;
  const { revision, extraMinutes, deadline } = delivery;
  const accommodation =
    revision !== null && extraMinutes !== null && deadline
      ? { revision, extraMinutes, deadline }
      : undefined;
  const settings = draftSettings.parse(delivery.settings);
  const now = new Date();
  return {
    organizationId,
    membershipId,
    last,
    version: {
      settings,
      draftId: delivery.draftId,
      questions: delivery.questions,
    },
    info: {
      ...eligibility(
        delivery,
        accommodation,
        last,
        settings.durationMinutes,
        now,
      ),
      ...policy(delivery, delivery.cameraAlternative, last, now, env),
    },
  };
}

export async function instructions(
  tx: Tx,
  actor: Actor,
  id: string,
  env?: Environment,
) {
  const scope = await learnerScope(tx, actor);
  let row = await recipient(tx, scope, id);
  const now = new Date();
  const latestAttempt = row.attempts[0];
  // A delayed worker must never result in a speculative receipt.
  if (
    latestAttempt &&
    !latestAttempt.finishedAt &&
    latestAttempt.deadline <= now
  ) {
    const { membershipId, organizationId } = scope;
    await finalize(
      tx,
      { kind: "expired", membershipId, organizationId, assignmentId: id },
      now,
    );
    row = await recipient(tx, scope, id);
  }
  const { instructions, version } = row.assignment;
  return learnerInstructions.parse({
    ...overview(row, now),
    ...policy(row.assignment, row.cameraAlternative, latestAttempt, now, env),
    instructions,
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
