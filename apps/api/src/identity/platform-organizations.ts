import {
  directoryPageSize,
  directoryQuery,
  platformDirectory,
  platformOrganization,
} from "@proctara/contracts";
import { z } from "zod";
import { billingUsage, planView } from "../billing/overview.js";
import { Prisma } from "../generated/prisma/client.js";
import { effectiveOrganization } from "./entitlements.js";
import { denied } from "./errors.js";
import { platformTerms, verifyOperator } from "./platform.js";
import { audit, type Actor, type Tx } from "./tenancy.js";

export async function organizationDirectory(
  tx: Tx,
  actor: Actor,
  input: unknown,
) {
  await verifyOperator(tx, actor);
  const { q, tier, state, access, page, sort } = directoryQuery.parse(input);
  const offset = (Number(page ?? 1) - 1) * directoryPageSize;
  const order =
    sort === "newest"
      ? Prisma.sql`"createdAt" DESC,id`
      : Prisma.sql`lower(name),id`;
  // Treat percent and underscore as ordinary characters, including in pasted names.
  const filter = Prisma.sql`
    WITH terms AS (${platformTerms(new Date())}), directory AS (
      SELECT t.id,t.name,t."createdAt",t.access::text AS access,t.status AS state,coalesce(p.tier::text,'custom') AS tier
      FROM terms t JOIN "Plan" p ON p.id=t."effectivePlan"
    )
    SELECT * FROM directory WHERE true
      ${access && access !== "all" ? Prisma.sql`AND access=${access}` : Prisma.empty}
      ${q ? Prisma.sql`AND (id=lower(${q}) OR position(lower(${q}) in lower(name))>0)` : Prisma.empty}
      ${tier && tier !== "all" ? Prisma.sql`AND tier=${tier}` : Prisma.empty}
      ${state && state !== "all" ? Prisma.sql`AND state=${state}` : Prisma.empty}`;
  const rows = await tx.$queryRaw<
    {
      id: string;
      name: string;
      createdAt: Date;
      state: string;
      access: string;
      tier: string;
      total: number;
    }[]
  >`
    SELECT *, (count(*) OVER ())::float8 AS total FROM (${filter}) matches
    ORDER BY ${order} LIMIT ${directoryPageSize} OFFSET ${offset}`;
  // An old page link can be empty even when earlier pages still match.
  let total = rows[0]?.total ?? 0;
  if (!rows.length && offset) {
    const [count] = await tx.$queryRaw<
      { total: number }[]
    >`SELECT count(*)::float8 AS total FROM (${filter}) matches`;
    total = count?.total ?? 0;
  }
  const result = platformDirectory.parse({
    total,
    items: rows.map(({ id, name, createdAt, state, tier, access }) => ({
      access,
      id,
      name,
      createdAt: createdAt.toISOString(),
      state,
      tier,
    })),
  });
  await audit(
    tx,
    actor.user.id,
    null,
    "platform.organizations.listed",
    "directory",
  );
  return result;
}

export async function organizationProfile(
  tx: Tx,
  actor: Actor,
  input: unknown,
) {
  await verifyOperator(tx, actor);
  const id = z.uuid().parse(input);
  const row = await tx.organization.findUnique({
    where: { id },
    include: {
      plan: true,
      accessChanges: {
        orderBy: { revision: "desc" },
        take: 5,
        select: {
          revision: true,
          access: true,
          reason: true,
          members: true,
          attempts: true,
          createdAt: true,
        },
      },
    },
  });
  if (!row) throw denied();
  const at = new Date();
  const org = await effectiveOrganization(tx, row, at);
  const plan = planView(org.plan);
  const [usage, groups, evidence] = await Promise.all([
    billingUsage(tx, id, at),
    tx.membership.groupBy({
      by: ["role"],
      where: { organizationId: id, active: true },
      _count: true,
    }),
    tx.privateAsset.aggregate({
      where: { organizationId: id, sourceId: null, purpose: "evidence" },
      _sum: { bytes: true },
    }),
  ]);
  const roles = new Map(groups.map((g) => [g.role, g._count]));
  const result = platformOrganization.parse({
    id: org.id,
    access: org.access,
    accessRevision: org.accessRevision,
    accessHistory: row.accessChanges.map((change) => ({
      ...change,
      createdAt: change.createdAt.toISOString(),
    })),
    name: org.name,
    createdAt: org.createdAt.toISOString(),
    timezone: org.timezone,
    requireAdminMfa: org.requireAdminMfa,
    asOf: at.toISOString(),
    tier: plan.tier,
    limits: plan.limits,
    state: org.planId === "free" ? "free" : (org.subscriptionState ?? "manual"),
    periodEnd: org.periodEnd?.toISOString() ?? null,
    usage: {
      ...usage,
      admins: roles.get("admin") ?? 0,
      instructors: roles.get("instructor") ?? 0,
      learners: roles.get("learner") ?? 0,
      evidenceBytes: String(evidence._sum.bytes ?? 0),
    },
  });
  await audit(tx, actor.user.id, null, "platform.organization.viewed", id);
  return result;
}
