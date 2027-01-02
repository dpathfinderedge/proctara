import {
  auditActivities,
  auditArea,
  directoryPageSize,
  platformAuditAction,
  platformAuditEntry,
  platformAuditLog,
  platformAuditQuery,
} from "@proctara/contracts";
import type { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { denied } from "./errors.js";
import { verifyOperator } from "./platform.js";
import { audit, type Actor, type Tx } from "./tenancy.js";

type Entry = z.infer<typeof platformAuditEntry>;
type Action = Entry["action"];
type Row = Pick<Entry, "id" | "actorId" | "action" | "targetOperator"> & {
  createdAt: Date;
  orgId: string | null;
  orgName: string | null;
  targetId: string;
};

function projection(row: Row): Entry {
  const {
    action,
    createdAt,
    actorId,
    id,
    targetOperator,
    orgId,
    orgName,
    targetId,
  } = row;
  const { revision, tier, source } = platformAuditEntry.shape;
  // targetId is polymorphic. Only surface known values for their specific
  // action, never a generic target or a free-text reason.
  return {
    id,
    action,
    actorId,
    createdAt: createdAt.toISOString(),
    targetOperator,
    organization:
      orgId && orgName !== null ? { id: orgId, name: orgName } : null,
    revision:
      action === "platform.plan.revised" ||
      action.startsWith("platform.settings.") ||
      action.startsWith("enterprise.")
        ? (revision.safeParse(targetId).data ?? null)
        : null,
    tier:
      action === "platform.plans.viewed"
        ? (tier.safeParse(targetId).data ?? null)
        : null,
    source:
      action === "platform.payments.listed"
        ? (source.safeParse(targetId).data ?? null)
        : null,
  };
}

function organizationTarget(action: Action) {
  return (
    action.startsWith("platform.organization.") ||
    action.startsWith("platform.support.") ||
    action === "platform.subscription.viewed" ||
    action === "platform.usage.viewed"
  );
}

export async function readPlatformAudit(tx: Tx, actor: Actor, input: unknown) {
  await verifyOperator(tx, actor);
  const { q, activity, from, to, operator, before } =
    platformAuditQuery.parse(input);
  const at = new Date();
  const area = auditArea.safeParse(activity);
  const actions: readonly Action[] =
    !activity || activity === "all"
      ? platformAuditAction.options
      : area.success
        ? auditActivities[area.data]
        : [platformAuditAction.parse(activity)];

  // Enterprise changes also appear in the organization's history. All other
  // operator records must have null tenant scope, including support lookups.
  const scope = Prisma.join(
    actions.map(
      (action) =>
        Prisma.sql`(${action}::text,${action.startsWith("enterprise.")}::boolean,${organizationTarget(action)}::boolean)`,
    ),
  );
  const catalog = Prisma.sql`WITH scope(action,tenant,workspace) AS (VALUES ${scope})`;
  const match = Prisma.sql`e.action=s.action AND (e."organizationId" IS NOT NULL)=s.tenant`;
  const workspace = Prisma.sql`CASE WHEN s.tenant THEN e."organizationId" WHEN s.workspace THEN e."targetId" END`;
  const filters = Prisma.sql`
    ${operator ? Prisma.sql`AND e."actorId"=${operator}` : Prisma.empty}
    ${from ? Prisma.sql`AND e."createdAt">=${new Date(from)}` : Prisma.empty}
    ${to ? Prisma.sql`AND e."createdAt"<=${new Date(to + "T23:59:59.999Z")}` : Prisma.empty}
    ${q ? Prisma.sql`AND ${workspace} IN (SELECT id FROM "Organization" WHERE id=lower(${q}) OR position(lower(${q}) in lower(name))>0)` : Prisma.empty}`;
  let cursor = Prisma.empty;
  if (before) {
    const [anchor] = await tx.$queryRaw<{ createdAt: Date }[]>`
      ${catalog} SELECT e."createdAt" FROM "AuditEvent" e JOIN scope s ON ${match}
      WHERE e.id=${before} ${filters}`;
    if (!anchor) throw denied();
    cursor = Prisma.sql`AND (e."createdAt",e.id)<(${anchor.createdAt},${before})`;
  }

  // Use the action/time/ID index for one bounded scan per allowed action.
  // Merge the candidates before looking up workspace names and bootstrap users.
  const limit = directoryPageSize + 1;
  const rows = await tx.$queryRaw<Row[]>`
    ${catalog}, page AS (
      SELECT r.* FROM scope s
      CROSS JOIN LATERAL (
        SELECT e.id,e."createdAt",e.action,e."actorId",e."targetId",${workspace} AS workspace
        FROM "AuditEvent" e WHERE ${match} ${filters} ${cursor}
        ORDER BY e."createdAt" DESC,e.id DESC LIMIT ${limit}
      ) r
      ORDER BY r."createdAt" DESC,r.id DESC LIMIT ${limit}
    )
    SELECT p.id,p."createdAt",p.action,p."actorId",p."targetId",o.id AS "orgId",o.name AS "orgName",u.id AS "targetOperator"
    FROM page p LEFT JOIN "Organization" o ON o.id=p.workspace
    LEFT JOIN "User" u ON p.action='platform.bootstrap' AND p."targetId"=u.id
    ORDER BY p."createdAt" DESC,p.id DESC`;
  const items = rows.slice(0, directoryPageSize).map(projection);
  const result = platformAuditLog.parse({
    asOf: at.toISOString(),
    items,
    next: rows.length > directoryPageSize ? items.at(-1)?.id : null,
  });
  await audit(tx, actor.user.id, null, "platform.audit.viewed", "audit");
  return result;
}
