import { z } from "zod";
import {
  comparison,
  questionOutcome,
  performanceMetrics,
  performanceReport,
  type reportQuery,
} from "@proctara/contracts";
import { Prisma } from "../generated/prisma/client.js";
import { readWorkspace, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { canMonitor } from "../identity/entitlements.js";
import { metrics, rankedOutcomes, startedAssignments } from "./analytics.js";
import { questionPage } from "./question-outcomes.js";

type Query = z.infer<typeof reportQuery>;

function grouping(
  group: Exclude<Query["group"], "question">,
  cohortId: string | undefined,
  org: string,
  timezone: string,
) {
  switch (group) {
    case "assessment":
      return Prisma.sql`
 SELECT b.*,v.id AS key,concat(v.settings->>'title',' · v',v.number) AS label
 FROM best b JOIN "AssessmentVersion" v ON v.id=b."versionId" AND v."organizationId"=${org}`;
    case "cohort":
      return Prisma.sql`
 SELECT b.*,c.id AS key,c.name AS label
 FROM best b JOIN "CohortMember" cm ON cm."membershipId"=b."membershipId" AND cm."organizationId"=${org}
 JOIN "Cohort" c ON c.id=cm."cohortId" AND c."organizationId"=${org}
 WHERE c."archivedAt" IS NULL ${cohortId ? Prisma.sql`AND c.id=${cohortId}` : Prisma.empty}`;
    case "instructor":
    case "learner": {
      const column =
        group === "learner"
          ? Prisma.sql`b."membershipId"`
          : Prisma.sql`b."ownerId"`;
      return Prisma.sql`
 SELECT b.*,m.id AS key,u.name AS label
 FROM best b JOIN "Membership" m ON m.id=${column} AND m."organizationId"=${org}
 JOIN "User" u ON u.id=m."userId"`;
    }
    case "month":
      return Prisma.sql`
 SELECT b.*,period AS key,period AS label FROM best b
 CROSS JOIN LATERAL (SELECT to_char(b."startsAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timezone},'YYYY-MM') AS period) t`;
  }
}

export async function reportScope(tx: Tx, actor: Actor, query: Query) {
  if (!actor.activeOrganizationId) throw denied();
  const member = await readWorkspace(tx, actor, actor.activeOrganizationId);
  const {
    organizationId: org,
    organization: { timezone, plan },
  } = member;
  if (member.removedAt || !["admin", "instructor"].includes(member.role))
    throw denied();
  const instructor = member.role === "instructor";
  if (instructor && query.group === "instructor") throw denied();
  const cohorts = plan.capabilities.includes("cohortManagement");
  if (!cohorts && (query.cohortId || query.group === "cohort"))
    throw new IdentityError(
      403,
      "PLAN_RESTRICTED",
      "Cohort comparisons require cohort management.",
    );
  const filters = [startedAssignments(new Date())];
  if (instructor) filters.push(Prisma.sql`d."ownerId"=${member.id}`);
  if (query.versionId) {
    const version = await tx.assessmentVersion.findFirst({
      where: {
        id: query.versionId,
        organizationId: org,
        ...(instructor ? { draft: { ownerId: member.id } } : {}),
      },
      select: { id: true },
    });
    if (!version) throw denied();
    filters.push(Prisma.sql`v.id=${version.id}`);
  }
  if (query.cohortId) {
    const cohort = await tx.cohort.findFirst({
      where: { id: query.cohortId, organizationId: org, archivedAt: null },
      select: { id: true },
    });
    if (!cohort) throw denied();
    filters.push(
      Prisma.sql`EXISTS (SELECT 1 FROM "CohortMember" cm WHERE cm."organizationId"=${org} AND cm."cohortId"=${cohort.id} AND cm."membershipId"=r."membershipId")`,
    );
  }
  return { org, timezone, plan, instructor, cohorts, filters };
}
export async function performance(
  tx: Tx,
  actor: Actor,
  query: Query,
  pageSize = 15,
) {
  const { org, timezone, plan, instructor, cohorts, filters } =
    await reportScope(tx, actor, query);
  // Timestamps are stored as UTC without zone. Resolve both local midnights
  // separately so a daylight-saving transition never adds or loses a day.
  if (query.from)
    filters.push(
      Prisma.sql`a."startsAt" >= (${query.from}::date::timestamp AT TIME ZONE ${timezone} AT TIME ZONE 'UTC')`,
    );
  if (query.to)
    filters.push(
      Prisma.sql`a."startsAt" < ((${query.to}::date+1)::timestamp AT TIME ZONE ${timezone} AT TIME ZONE 'UTC')`,
    );
  const signals = canMonitor(plan);
  const ranked = rankedOutcomes(org, Prisma.join(filters, " AND "), signals);
  const stats = Prisma.sql`${metrics}, coalesce(sum(attempts),0)::int AS attempts,
 ${signals ? Prisma.sql`coalesce(sum(flagged),0)::int` : Prisma.sql`NULL::int`} AS flagged`;
  const order =
    query.group === "month"
      ? Prisma.sql`label DESC`
      : Prisma.sql`lower(label),key`;
  const pagination = Prisma.sql`LIMIT ${pageSize + 1} OFFSET ${(query.page - 1) * pageSize}`;
  const search = query.q ?? "";
  let page: Prisma.Sql;
  if (query.group === "question") {
    if (!query.versionId) throw denied();
    page = questionPage(org, query.versionId, instructor, search, pagination);
  } else {
    page = Prisma.sql`
      groupset AS (${grouping(query.group, query.cohortId, org, timezone)}),
      page AS (
        SELECT key AS id,label,${stats} FROM groupset
        WHERE strpos(lower(label),lower(${search}))>0
        GROUP BY key,label ORDER BY ${order} ${pagination}
      )`;
  }
  // Calculate the overall population before expanding into cohorts or questions.
  const raw = await tx.$queryRaw`
 WITH ranked AS (${ranked}),best AS (SELECT * FROM ranked WHERE rank=1),
 overall AS (SELECT ${stats} FROM best),
 ${page}
 SELECT to_jsonb(overall) AS summary,
 coalesce((SELECT jsonb_agg(page) FROM page),'[]'::jsonb) AS rows FROM overall`;
  const [{ summary, rows }] = z
    .tuple([
      z.object({
        summary: performanceMetrics,
        rows: z.array(z.unknown()).max(pageSize + 1),
      }),
    ])
    .parse(raw);
  const schema =
    pageSize === 15
      ? performanceReport
      : performanceReport.extend({
          rows: z.array(comparison).max(pageSize),
          questions: z.array(questionOutcome).max(pageSize).optional(),
        });
  return schema.parse({
    timezone,
    cohorts,
    summary,
    ...(query.group === "question"
      ? { rows: [], questions: rows.slice(0, pageSize) }
      : { rows: rows.slice(0, pageSize) }),
    more: rows.length > pageSize,
  });
}
