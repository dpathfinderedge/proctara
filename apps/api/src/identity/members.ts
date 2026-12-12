import type { z } from "zod";
import { memberQuery } from "@proctara/contracts";
import {
  workspace,
  changeMember,
  audit,
  type Tx,
  type Actor,
} from "./tenancy.js";
import { denied } from "./errors.js";
import { requireResolvedOwnership } from "../assessments/ownership.js";
const fields = {
  id: true,
  role: true,
  active: true,
  removedAt: true,
  createdAt: true,
  user: { select: { name: true, email: true } },
} as const;
export async function listMembers(
  tx: Tx,
  actor: Actor,
  query: z.infer<typeof memberQuery>,
) {
  const admin = await workspace(tx, actor, actor.activeOrganizationId, true);
  const where = {
    organizationId: admin.organizationId,
    ...(query.role ? { role: query.role } : {}),
    ...(query.status === "removed"
      ? { removedAt: { not: null } }
      : query.status
        ? { removedAt: null, active: query.status === "active" }
        : {}),
    ...(query.q
      ? {
          user: {
            OR: [
              { name: { contains: query.q, mode: "insensitive" as const } },
              { email: { contains: query.q, mode: "insensitive" as const } },
            ],
          },
        }
      : {}),
  };
  const items = await tx.membership.findMany({
    where: { ...where, ...(query.after ? { id: { gt: query.after } } : {}) },
    orderBy: { id: "asc" },
    take: 51,
    select: fields,
  });
  const total = await tx.membership.count({ where });
  const counts = await tx.membership.groupBy({
    by: ["role"],
    where: { organizationId: admin.organizationId, active: true },
    _count: { _all: true },
  });
  const roles = { admin: 0, instructor: 0, learner: 0 };
  for (const row of counts) roles[row.role] = row._count._all;
  return {
    items: items.slice(0, 50),
    next: items.length > 50 ? items[49]?.id : null,
    total,
    roles,
  };
}
export async function memberDetails(tx: Tx, actor: Actor, id: string) {
  const admin = await workspace(tx, actor, actor.activeOrganizationId, true);
  const member = await tx.membership.findFirst({
    where: { id, organizationId: admin.organizationId },
    select: fields,
  });
  if (!member) throw denied();
  const activity = await tx.auditEvent.findMany({
    where: { organizationId: admin.organizationId, targetId: id },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 20,
    select: { id: true, action: true, createdAt: true },
  });
  return { member, activity };
}
export async function removeMember(tx: Tx, actor: Actor, id: string) {
  const admin = await workspace(tx, actor, actor.activeOrganizationId, true);
  const member = await tx.membership.findFirst({
    where: { id, organizationId: admin.organizationId },
  });
  if (!member) throw denied();
  if (member.removedAt) return { id };
  await requireResolvedOwnership(tx, admin.organizationId, id);
  await changeMember(tx, actor, id, { active: false });
  await tx.membership.update({
    where: { id },
    data: { removedAt: new Date() },
  });
  await audit(
    tx,
    actor.user.id,
    admin.organizationId,
    "membership.removed",
    id,
  );
  return { id };
}
