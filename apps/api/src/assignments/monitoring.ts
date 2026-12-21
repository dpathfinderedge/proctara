import { z } from "zod";
import { monitorCounts, type monitorQuery } from "@proctara/contracts";
import type { Tx } from "../identity/tenancy.js";

const result = z.tuple([
  monitorCounts.extend({
    page: z.array(
      z.strictObject({
        id: z.uuid(),
        needsReview: z.boolean(),
        uncertain: z.boolean(),
      }),
    ),
  }),
]);

// Called only after author, assignment ownership and entitlement checks.
// Classify the latest attempt per recipient before pagination. No answer
// payloads or private notes enter the summary or cursor.
export async function sessionIndex(
  tx: Tx,
  organizationId: string,
  assignmentId: string,
  now: Date,
  { after, filter = "all" }: z.infer<typeof monitorQuery>,
  limit: number,
) {
  const rows = await tx.$queryRaw`
WITH latest AS (
 SELECT DISTINCT ON ("membershipId") "membershipId",id,deadline,"finishedAt","lastContactAt"
 FROM "ExamAttempt"
 WHERE "organizationId"=${organizationId} AND "assignmentId"=${assignmentId}
 ORDER BY "membershipId",number DESC
), signals AS (
 SELECT s.id,s."attemptId",s.kind
 FROM latest a JOIN "BrowserSignal" s ON s."attemptId"=a.id
 WHERE s."organizationId"=${organizationId}
), reviews AS (
 SELECT DISTINCT ON (v."signalId") v."signalId",v.decision
 FROM "SignalReview" v JOIN signals s ON s.id=v."signalId"
 WHERE v."organizationId"=${organizationId}
 ORDER BY v."signalId",v.revision DESC
), flagged AS (
 SELECT DISTINCT s."attemptId"
 FROM signals s LEFT JOIN reviews v ON v."signalId"=s.id
 WHERE v.decision='followUp' OR (v.decision IS NULL AND s.kind <> 'snapshot')
), sessions AS (
 SELECT r."membershipId" AS id,
 CASE WHEN a.id IS NULL THEN 'waiting'
      WHEN a."finishedAt" IS NOT NULL THEN 'submitted'
      WHEN a.deadline <= ${now} THEN 'finalizing'
      ELSE 'active' END AS state,
 COALESCE(a."finishedAt" IS NULL AND a.deadline > ${now} AND a."lastContactAt" < ${new Date(+now - 45000)}, false) AS uncertain,
 f."attemptId" IS NOT NULL AS flagged
 FROM "AssignmentRecipient" r
 LEFT JOIN latest a ON a."membershipId"=r."membershipId"
 LEFT JOIN flagged f ON f."attemptId"=a.id
 WHERE r."organizationId"=${organizationId} AND r."assignmentId"=${assignmentId} AND r."removedAt" IS NULL
), selected AS (
 SELECT id,flagged AS "needsReview",uncertain FROM sessions
 WHERE id > ${after ?? ""} AND (
   ${filter}='all' OR state=${filter} OR (${filter}='flagged' AND flagged) OR (${filter}='uncertain' AND uncertain)
 )
 ORDER BY id LIMIT ${limit + 1}
)
SELECT count(*)::int AS "all",
 count(*) FILTER (WHERE state='active')::int AS active,
 count(*) FILTER (WHERE state='waiting')::int AS waiting,
 count(*) FILTER (WHERE state='submitted')::int AS submitted,
 count(*) FILTER (WHERE uncertain)::int AS uncertain,
 count(*) FILTER (WHERE flagged)::int AS flagged,
 COALESCE((SELECT jsonb_agg(selected ORDER BY id) FROM selected),'[]'::jsonb) AS page
 FROM sessions`;
  const [{ page, ...counts }] = result.parse(rows);
  return { page, counts };
}
