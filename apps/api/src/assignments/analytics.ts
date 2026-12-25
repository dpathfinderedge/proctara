import { assignmentAnalytics } from "@proctara/contracts";
import { readAuthor } from "../assessments/drafts.js";
import type { Tx, Actor } from "../identity/tenancy.js";
import { read } from "./service.js";

export async function analytics(tx: Tx, actor: Actor, id: string) {
  const { organizationId } = await read(tx, await readAuthor(tx, actor), id);
  // One row per eligible recipient, including those who never started. An
  // ungraded retry counts as pending without displacing an earlier grade.
  const [row] = await tx.$queryRaw<unknown[]>`
 WITH ranked AS (
 SELECT r."membershipId",e.id,e."finishedAt",
 (g.breakdown->>'total')::numeric AS points,
 (g.breakdown->>'maximum')::numeric AS maximum,
 (g.breakdown->>'passed')::boolean AS passed,
 count(*) FILTER (WHERE e."finishedAt" IS NOT NULL) OVER w AS submitted,
 count(*) FILTER (WHERE e."finishedAt" IS NOT NULL AND g."finalizedAt" IS NULL) OVER w AS pending,
 row_number() OVER (w ORDER BY (g.breakdown->>'total')::numeric DESC NULLS LAST,e.number) AS rank
 FROM "AssignmentRecipient" r
 JOIN "Membership" m ON m.id=r."membershipId" AND m."organizationId"=r."organizationId"
 JOIN "User" u ON u.id=m."userId"
 LEFT JOIN "ExamAttempt" e ON e."organizationId"=r."organizationId" AND e."assignmentId"=r."assignmentId" AND e."membershipId"=r."membershipId"
 LEFT JOIN "AttemptGrade" g ON g."organizationId"=e."organizationId" AND g."attemptId"=e.id AND g."finalizedAt" IS NOT NULL AND e."finishedAt" IS NOT NULL
 WHERE r."organizationId"=${organizationId} AND r."assignmentId"=${id} AND r."removedAt" IS NULL
 AND m.active AND m.role='learner' AND m."removedAt" IS NULL AND u."emailVerified" AND NOT u.disabled
 WINDOW w AS (PARTITION BY r."membershipId")
 )
 SELECT count(*)::int AS eligible, count(id)::int AS started,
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
 ] AS bands FROM ranked WHERE rank=1`;
  return assignmentAnalytics.parse(row);
}
