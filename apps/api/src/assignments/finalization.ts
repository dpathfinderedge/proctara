import { Prisma } from "../generated/prisma/client.js";
import type { Tx } from "../identity/tenancy.js";

type Target =
  | { kind: "sweep" }
  | {
      kind: "expired";
      organizationId: string;
      assignmentId: string;
      membershipId: string;
    }
  | { kind: "manual"; organizationId: string; id: string; actorId: string }
  | {
      kind: "closed";
      organizationId: string;
      assignmentId: string;
      actorId: string;
    };

// The first finishedAt transition also schedules grading and the receipt via
// queue_attempt_submission. Replays cannot enqueue or audit a second time.
// Request paths already hold the workspace lock. The sweep skips busy attempts.
export function finalize(
  tx: Pick<Tx, "$executeRaw">,
  target: Target,
  now = new Date(),
) {
  const where =
    target.kind === "sweep"
      ? Prisma.sql`"deadline"<=${now} ORDER BY "deadline" LIMIT 100 FOR UPDATE SKIP LOCKED`
      : target.kind === "expired"
        ? Prisma.sql`"organizationId"=${target.organizationId} AND "assignmentId"=${target.assignmentId} AND "membershipId"=${target.membershipId} AND "deadline"<=${now}`
        : target.kind === "closed"
          ? Prisma.sql`"organizationId"=${target.organizationId} AND "assignmentId"=${target.assignmentId}`
          : Prisma.sql`"organizationId"=${target.organizationId} AND id=${target.id}`;
  const actor = "actorId" in target ? target.actorId : null;
  return tx.$executeRaw`WITH candidates AS (
    SELECT id FROM "ExamAttempt" WHERE "finishedAt" IS NULL AND ${where}
 ), finished AS (
    UPDATE "ExamAttempt" a
    SET "finishedAt"=LEAST(a."deadline",${now}),
        "outcome"=CASE WHEN a."deadline"<=${now} THEN 'expired' ELSE ${target.kind}::text END
    FROM candidates c WHERE a.id=c.id AND a."finishedAt" IS NULL
    RETURNING a.id,a."organizationId",a.outcome
 )
 INSERT INTO "AuditEvent" (id,"actorId","organizationId",action,"targetId")
 SELECT gen_random_uuid()::text, CASE WHEN outcome='expired' THEN NULL ELSE ${actor}::text END,
   "organizationId",CASE outcome WHEN 'manual' THEN 'attempt.submitted' ELSE 'attempt.'||outcome END,id
 FROM finished`;
}
