import { assignmentAnalytics } from "@proctara/contracts";
import { Prisma } from "../generated/prisma/client.js";
import { readAuthor } from "../assessments/drafts.js";
import type { Tx, Actor } from "../identity/tenancy.js";
import { read } from "./service.js";

// One row per learner per assignment. Count all submissions and open grading
// work before choosing the highest finalized attempt (earliest on ties).
export function rankedOutcomes(
  organizationId: string,
  filter: Prisma.Sql,
  signals = false,
) {
  const flagged = signals
    ? Prisma.sql`count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM "BrowserSignal" s WHERE s."organizationId"=e."organizationId"
    AND s."attemptId"=e.id AND s.kind <> 'snapshot'
  )) OVER w`
    : Prisma.sql`NULL::bigint`;
  return Prisma.sql`
 SELECT r."membershipId",r."assignmentId",e.id,
   a."versionId",a."startsAt",d."ownerId",
   (g.breakdown->>'total')::numeric AS points,
   (g.breakdown->>'maximum')::numeric AS maximum,
   (g.breakdown->>'passed')::boolean AS passed,
   count(e.id) OVER w AS attempts,
   ${flagged} AS flagged,
   count(e."finishedAt") OVER w AS submitted,
   count(*) FILTER (WHERE e."finishedAt" IS NOT NULL AND g."finalizedAt" IS NULL) OVER w AS pending,
   row_number() OVER (w ORDER BY (g.breakdown->>'total')::numeric DESC NULLS LAST,e.number) AS rank
 FROM "AssignmentRecipient" r
 JOIN "Assignment" a ON a.id=r."assignmentId" AND a."organizationId"=r."organizationId"
 JOIN "AssessmentVersion" v ON v.id=a."versionId" AND v."organizationId"=r."organizationId"
 JOIN "AssessmentDraft" d ON d.id=v."draftId" AND d."organizationId"=r."organizationId"
 JOIN "Membership" m ON m.id=r."membershipId" AND m."organizationId"=r."organizationId"
 JOIN "User" u ON u.id=m."userId"
 LEFT JOIN "ExamAttempt" e ON e."organizationId"=r."organizationId" AND e."assignmentId"=r."assignmentId" AND e."membershipId"=r."membershipId"
 LEFT JOIN "AttemptGrade" g ON g."organizationId"=e."organizationId" AND g."attemptId"=e.id AND g."finalizedAt" IS NOT NULL AND e."finishedAt" IS NOT NULL
 WHERE r."organizationId"=${organizationId} AND r."removedAt" IS NULL
   AND m.active AND m.role='learner' AND m."removedAt" IS NULL AND u."emailVerified" AND NOT u.disabled
   AND ${filter}
 WINDOW w AS (PARTITION BY r."assignmentId",r."membershipId")`;
}

export const metrics = Prisma.sql`
 count(*)::int AS eligible, count(id)::int AS started,
 (count(*) FILTER (WHERE submitted>0))::int AS completed,
 coalesce(sum(pending),0)::int AS pending, count(points)::int AS graded,
 count(passed)::int AS assessed,(count(*) FILTER (WHERE passed))::int AS passed,
 round(avg(100*points/maximum),2)::float8 AS average,
 ARRAY[
 (count(*) FILTER (WHERE points*5<maximum))::int,
 (count(*) FILTER (WHERE points*5>=maximum AND points*5<2*maximum))::int,
 (count(*) FILTER (WHERE points*5>=2*maximum AND points*5<3*maximum))::int,
 (count(*) FILTER (WHERE points*5>=3*maximum AND points*5<4*maximum))::int,
 (count(*) FILTER (WHERE points*5>=4*maximum))::int
 ] AS bands`;

export function startedAssignments(now: Date) {
  return Prisma.sql`a."cancelledAt" IS NULL AND a."startsAt"<=${now}`;
}

export async function analytics(tx: Tx, actor: Actor, id: string) {
  const { organizationId } = await read(tx, await readAuthor(tx, actor), id);
  const ranked = rankedOutcomes(
    organizationId,
    Prisma.sql`r."assignmentId"=${id}`,
  );
  return summarizeOutcomes(tx, ranked);
}

export async function summarizeOutcomes(tx: Tx, ranked: Prisma.Sql) {
  const [row] = await tx.$queryRaw<unknown[]>`WITH ranked AS (${ranked})
 SELECT ${metrics} FROM ranked WHERE rank=1`;
  return assignmentAnalytics.parse(row);
}
