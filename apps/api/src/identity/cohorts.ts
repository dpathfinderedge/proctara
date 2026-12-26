import type { z } from "zod";
import type {
  cohortInput,
  cohortChange,
  cohortQuery,
  listQuery,
} from "@proctara/contracts";
import { workspace, audit, type Tx, type Actor } from "./tenancy.js";
import { denied, IdentityError } from "./errors.js";

export const eligible = {
  active: true,
  removedAt: null,
  role: "learner" as const,
  user: { disabled: false, emailVerified: true },
};
export function pageOf<T extends { id: string }>(rows: T[], limit = 50) {
  return {
    items: rows.slice(0, limit),
    next: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null,
  };
}
async function rosterAccess(tx: Tx, actor: Actor, write = false) {
  const member = await workspace(tx, actor, actor.activeOrganizationId, write);
  if (member.role === "learner") throw denied();
  return member;
}
async function access(tx: Tx, actor: Actor, write = false) {
  const member = await rosterAccess(tx, actor, write);
  if (!member.organization.plan.capabilities.includes("cohortManagement"))
    throw new IdentityError(
      403,
      "PLAN_RESTRICTED",
      "Cohort management requires a plan that includes cohorts.",
    );
  return member;
}
async function capacity(tx: Tx, organizationId: string, limit: number | null) {
  if (
    limit !== null &&
    (await tx.cohort.count({ where: { organizationId, archivedAt: null } })) >=
      limit
  )
    throw new IdentityError(
      409,
      "COHORT_LIMIT",
      "The organization has reached its active cohort limit.",
    );
}
export async function listCohorts(
  tx: Tx,
  actor: Actor,
  query: z.infer<typeof cohortQuery>,
) {
  const m = await access(tx, actor);
  if (query.archived === "true" && m.role !== "admin") throw denied();
  const rows = await tx.cohort.findMany({
    where: {
      organizationId: m.organizationId,
      archivedAt: query.archived === "true" ? { not: null } : null,
      ...(query.q ? { name: { contains: query.q, mode: "insensitive" } } : {}),
      ...(query.after ? { id: { gt: query.after } } : {}),
    },
    orderBy: { id: "asc" },
    take: 51,
    select: {
      id: true,
      name: true,
      description: true,
      archivedAt: true,
      createdAt: true,
      _count: { select: { members: { where: { membership: eligible } } } },
    },
  });
  return pageOf(
    rows.map(({ _count, ...row }) => ({ ...row, memberCount: _count.members })),
  );
}
export async function createCohort(
  tx: Tx,
  actor: Actor,
  input: z.infer<typeof cohortInput>,
) {
  const m = await access(tx, actor, true);
  await capacity(tx, m.organizationId, m.organization.plan.cohortLimit);
  const row = await tx.cohort.create({
    data: { ...input, organizationId: m.organizationId },
  });
  await audit(tx, actor.user.id, m.organizationId, "cohort.created", row.id);
  return { id: row.id };
}
export async function updateCohort(
  tx: Tx,
  actor: Actor,
  id: string,
  input: z.infer<typeof cohortChange>,
) {
  const m = await access(tx, actor, true);
  const row = await tx.cohort.findFirst({
    where: { id, organizationId: m.organizationId },
  });
  if (!row) throw denied();
  if (input.archived === false && row.archivedAt)
    await capacity(tx, m.organizationId, m.organization.plan.cohortLimit);
  const { archived } = input;
  await tx.cohort.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.description === undefined
        ? {}
        : { description: input.description }),
      ...(archived === undefined
        ? {}
        : { archivedAt: archived ? (row.archivedAt ?? new Date()) : null }),
    },
  });
  await audit(tx, actor.user.id, m.organizationId, "cohort.updated", id);
  return { id };
}
export async function listLearners(
  tx: Tx,
  actor: Actor,
  query: z.infer<typeof listQuery>,
  cohortId?: string,
  excludeAssignment?: string,
) {
  const m = cohortId ? await access(tx, actor) : await rosterAccess(tx, actor);
  if (
    cohortId &&
    !(await tx.cohort.findFirst({
      where: {
        id: cohortId,
        organizationId: m.organizationId,
        ...(m.role === "admin" ? {} : { archivedAt: null }),
      },
    }))
  )
    throw denied();
  const rows = await tx.membership.findMany({
    where: {
      organizationId: m.organizationId,
      ...eligible,
      ...(excludeAssignment
        ? {
            deliveries: {
              none: { assignmentId: excludeAssignment, removedAt: null },
            },
          }
        : {}),
      ...(query.after ? { id: { gt: query.after } } : {}),
      ...(cohortId
        ? { cohorts: { some: { cohortId, organizationId: m.organizationId } } }
        : {}),
      ...(query.q
        ? {
            user: {
              ...eligible.user,
              OR: [
                { name: { contains: query.q, mode: "insensitive" } },
                { email: { contains: query.q, mode: "insensitive" } },
              ],
            },
          }
        : {}),
    },
    select: { id: true, user: { select: { name: true, email: true } } },
    orderBy: { id: "asc" },
    take: 51,
  });
  return pageOf(rows.map(({ id, user }) => ({ id, ...user })));
}
export async function changeRoster(
  tx: Tx,
  actor: Actor,
  id: string,
  ids: string[],
  remove: boolean,
) {
  const m = await access(tx, actor, true);
  const cohort = await tx.cohort.findFirst({
    where: { id, organizationId: m.organizationId },
  });
  if (!cohort) throw denied();
  if (cohort.archivedAt)
    throw new IdentityError(
      409,
      "COHORT_ARCHIVED",
      "Restore the cohort before changing its members.",
    );
  const membershipIds = [...new Set(ids)];
  // Removals can also clean up suspended or reclassified members; additions require current eligibility.
  const members = await tx.membership.findMany({
    where: {
      id: { in: membershipIds },
      organizationId: m.organizationId,
      ...(remove ? {} : eligible),
    },
    select: {
      id: true,
      userId: true,
      user: { select: { optionalNotices: true } },
    },
  });
  if (members.length !== membershipIds.length) throw denied();
  if (remove)
    await tx.cohortMember.deleteMany({
      where: {
        cohortId: id,
        organizationId: m.organizationId,
        membershipId: { in: membershipIds },
      },
    });
  else {
    const existing = await tx.cohortMember.findMany({
      where: { cohortId: id, membershipId: { in: membershipIds } },
      select: { membershipId: true },
    });
    const added = members.filter(
      (member) => !existing.some((e) => e.membershipId === member.id),
    );
    await tx.cohortMember.createMany({
      data: added.map((member) => ({
        organizationId: m.organizationId,
        cohortId: id,
        membershipId: member.id,
      })),
      skipDuplicates: true,
    });
    if (m.organization.cohortNotices)
      await tx.notice.createMany({
        data: added
          .filter((member) => member.user.optionalNotices)
          .map((member) => ({
            userId: member.userId,
            message: `You were added to ${cohort.name} in ${m.organization.name}.`,
          })),
      });
  }
  await audit(
    tx,
    actor.user.id,
    m.organizationId,
    remove ? "cohort.members.removed" : "cohort.members.added",
    id,
  );
  return { id };
}
