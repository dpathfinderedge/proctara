import { Prisma } from "../generated/prisma/client.js";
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
  const rows = await tx.$queryRaw(
    sessionQuery(
      organizationId,
      assignmentId,
      now,
      { ...(after ? { after } : {}), filter },
      limit,
    ),
  );
  const [{ page, ...counts }] = result.parse(rows);
  return { page, counts };
}

export function sessionQuery(
  organizationId: string,
  assignmentId: string,
  now: Date,
  { after, filter = "all" }: z.infer<typeof monitorQuery>,
  limit: number,
) {
  return Prisma.sql`
WITH sessions AS (
 SELECT r."membershipId" AS id,
 CASE WHEN a.id IS NULL THEN 'waiting'
      WHEN a."finishedAt" IS NOT NULL THEN 'submitted'
      WHEN a.deadline <= ${now} THEN 'finalizing'
      ELSE 'active' END AS state,
 COALESCE(a."finishedAt" IS NULL AND a.deadline > ${now} AND a."lastContactAt" < ${new Date(+now - 45000)}, false) AS uncertain,
 EXISTS (
   SELECT 1 FROM "BrowserSignal" s
   LEFT JOIN LATERAL (
     SELECT decision FROM "SignalReview"
     WHERE "organizationId"=r."organizationId" AND "signalId"=s.id
     ORDER BY revision DESC LIMIT 1
   ) review ON true
   WHERE s."organizationId"=r."organizationId" AND s."attemptId"=a.id
   AND (s.kind <> 'snapshot' OR s.id IN (
     SELECT "signalId" FROM "SignalReview"
     WHERE "organizationId"=${organizationId} AND decision='followUp'
   ))
   AND (review.decision='followUp' OR (review.decision IS NULL AND s.kind <> 'snapshot'))
 ) AS flagged
 FROM "AssignmentRecipient" r
 LEFT JOIN LATERAL (
   SELECT id,deadline,"finishedAt","lastContactAt" FROM "ExamAttempt"
   WHERE "organizationId"=r."organizationId" AND "assignmentId"=r."assignmentId" AND "membershipId"=r."membershipId"
   ORDER BY number DESC LIMIT 1
 ) a ON true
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
}
