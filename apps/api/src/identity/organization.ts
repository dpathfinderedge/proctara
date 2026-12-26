import { organizationSettings, type auditQuery } from "@proctara/contracts";
import type { z } from "zod";
import {
  readWorkspace,
  workspace,
  audit,
  type Tx,
  type Actor,
} from "./tenancy.js";
import { pageOf } from "./cohorts.js";
import { denied } from "./errors.js";

export async function readSettings(tx: Tx, actor: Actor) {
  const m = await workspace(tx, actor, actor.activeOrganizationId, true);
  // Explicit projection keeps secrets, plan internals and unrelated ORM fields off the wire.
  const o = m.organization;
  return organizationSettings.parse({
    name: o.name,
    contactEmail: o.contactEmail,
    description: o.description,
    timezone: o.timezone,
    dateFormat: o.dateFormat,
    defaultDurationMinutes: o.defaultDurationMinutes,
    defaultAttempts: o.defaultAttempts,
    defaultShuffle: o.defaultShuffle,
    defaultReleasePolicy: o.defaultReleasePolicy,
    cohortNotices: o.cohortNotices,
  });
}
export async function saveSettings(
  tx: Tx,
  actor: Actor,
  data: z.infer<typeof organizationSettings>,
) {
  const m = await workspace(tx, actor, actor.activeOrganizationId, true);
  await tx.organization.update({ where: { id: m.organizationId }, data });
  await audit(
    tx,
    actor.user.id,
    m.organizationId,
    "organization.settings.updated",
    m.organizationId,
  );
  return data;
}
export async function listAudit(
  tx: Tx,
  actor: Actor,
  query: z.infer<typeof auditQuery>,
  limit = 50,
) {
  if (!actor.activeOrganizationId) throw denied();
  const m = await readWorkspace(tx, actor, actor.activeOrganizationId, true);
  if (m.removedAt) throw denied();
  const cursor = query.after
    ? await tx.auditEvent.findFirst({
        where: { id: query.after, organizationId: m.organizationId },
        select: { id: true, createdAt: true },
      })
    : null;
  if (query.after && !cursor) throw denied();
  const rows = await tx.auditEvent.findMany({
    where: {
      organizationId: m.organizationId,
      ...(cursor
        ? {
            AND: [
              {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              },
            ],
          }
        : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.q
        ? {
            OR: [
              { action: { contains: query.q, mode: "insensitive" } },
              { targetId: { contains: query.q, mode: "insensitive" } },
            ],
          }
        : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: {
      id: true,
      action: true,
      targetId: true,
      createdAt: true,
      actorId: true,
    },
  });
  const ids = rows.flatMap((row) => (row.actorId ? [row.actorId] : []));
  const actors = await tx.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  const names = new Map(actors.map((a) => [a.id, a.name]));
  return pageOf(
    rows.map(({ actorId, ...row }) => ({
      ...row,
      actor: actorId ? (names.get(actorId) ?? "Former user") : "System",
      outcome: "success" as const,
    })),
    limit,
  );
}
export async function dashboard(tx: Tx, actor: Actor) {
  const m = await workspace(tx, actor, actor.activeOrganizationId, true);
  const organizationId = m.organizationId;
  const [activeMembers, pendingInvitations, activeCohorts] = await Promise.all([
    tx.membership.count({ where: { organizationId, active: true } }),
    tx.invitation.count({
      where: { organizationId, closedAt: null, expiresAt: { gt: new Date() } },
    }),
    tx.cohort.count({ where: { organizationId, archivedAt: null } }),
  ]);
  return {
    activeMembers,
    pendingInvitations,
    activeCohorts,
    cohortLimit: m.organization.plan.cohortLimit,
    storageUsedBytes:
      (
        await tx.privateAsset.aggregate({
          where: { organizationId, sourceId: null },
          _sum: { bytes: true },
        })
      )._sum.bytes ?? 0,
    storageLimitBytes:
      m.organization.plan.storageLimitBytes === null
        ? null
        : Number(m.organization.plan.storageLimitBytes),
  };
}
