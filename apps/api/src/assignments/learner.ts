import type { z } from "zod";
import {
  draftSettings,
  learnerAssignment,
  learnerInstructions,
  type myAssignmentsQuery,
} from "@proctara/contracts";
import { workspace, type Actor, type Tx } from "../identity/tenancy.js";
import { denied } from "../identity/errors.js";
import { latest, timing } from "./service.js";

async function learnerScope(tx: Tx, actor: Actor) {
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
  const row = await tx.assignmentRecipient.findFirst({
    where: { ...(await learnerScope(tx, actor)), assignmentId: id },
    select: {
      ...selection,
      assignment: {
        select: {
          ...selection.assignment.select,
          instructions: true,
          navigation: true,
          security: true,
        },
      },
    },
  });
  if (!row) throw denied();
  return row;
}
type Saved = Awaited<ReturnType<typeof recipient>>;
type Summary = Pick<Saved, "accommodations"> & {
  assignment: Omit<
    Saved["assignment"],
    "instructions" | "navigation" | "security"
  >;
};
function overview(row: Summary, now: Date) {
  const a = row.assignment;
  const { title, durationMinutes } = draftSettings.parse(a.version.settings);
  const { deadline, extraMinutes } = timing(
    row.accommodations[0],
    a.endsAt.toISOString(),
  );
  return learnerAssignment.parse({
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
export async function instructions(tx: Tx, actor: Actor, id: string) {
  const row = await recipient(tx, actor, id);
  const now = new Date();
  const { instructions, navigation, security, version } = row.assignment;
  return learnerInstructions.parse({
    ...overview(row, now),
    instructions,
    navigation,
    security,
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
