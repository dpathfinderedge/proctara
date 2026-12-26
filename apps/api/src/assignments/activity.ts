import { activityResponse } from "@proctara/contracts";
import { Prisma } from "../generated/prisma/client.js";
import { readWorkspace, type Actor, type Tx } from "../identity/tenancy.js";
import { denied } from "../identity/errors.js";
import {
  rankedOutcomes,
  startedAssignments,
  summarizeOutcomes,
} from "./analytics.js";
import { canMonitor } from "../identity/entitlements.js";

export async function activity(tx: Tx, actor: Actor) {
  if (!actor.activeOrganizationId) throw denied();
  const m = await readWorkspace(tx, actor, actor.activeOrganizationId);
  if (m.removedAt || !["admin", "instructor", "learner"].includes(m.role))
    throw denied();
  const { organizationId: org, role } = m;
  const learner = role === "learner";
  const owner =
    role === "instructor" ? Prisma.sql`AND d."ownerId"=${m.id}` : Prisma.empty;
  const now = new Date();
  // A personal camera accommodation can differ from the assigned delivery mode.
  const details = Prisma.sql`v.settings->>'title' AS title, v.number AS "versionNumber",
    ${learner ? Prisma.sql`NULL::text` : Prisma.sql`a.security`} AS security`;
  // Rank personal deadlines before limiting the list. Organization-wide extensions
  // only describe the staff window and must never extend a learner's own access.
  const recipient = learner
    ? Prisma.sql`
 JOIN "AssignmentRecipient" r ON r."organizationId"=a."organizationId" AND r."assignmentId"=a.id AND r."membershipId"=${m.id} AND r."removedAt" IS NULL
 LEFT JOIN LATERAL (SELECT deadline FROM "Accommodation" WHERE "organizationId"=${org} AND "assignmentId"=a.id AND "membershipId"=r."membershipId" ORDER BY revision DESC LIMIT 1) c ON true
 LEFT JOIN LATERAL (SELECT number,deadline,"finishedAt" FROM "ExamAttempt" WHERE "organizationId"=${org} AND "assignmentId"=a.id AND "membershipId"=r."membershipId" ORDER BY number DESC LIMIT 1) last_try ON true`
    : Prisma.empty;
  const schedule = await tx.$queryRaw`
 WITH windows AS (
 SELECT a.id,${details},a."startsAt",
 ${
   learner
     ? Prisma.sql`
 CASE WHEN last_try."finishedAt" IS NULL AND last_try.number IS NOT NULL THEN last_try.deadline ELSE greatest(a."endsAt",c.deadline) END AS deadline,
 (last_try."finishedAt" IS NULL AND last_try.number IS NOT NULL) AS running`
     : Prisma.sql`coalesce(a."extendedUntil",a."endsAt") AS deadline,false AS running`
 }
 FROM "Assignment" a
 JOIN "AssessmentVersion" v ON v.id=a."versionId" AND v."organizationId"=a."organizationId"
 JOIN "AssessmentDraft" d ON d.id=v."draftId" AND d."organizationId"=a."organizationId"
 ${recipient}
 WHERE a."organizationId"=${org} AND a."cancelledAt" IS NULL AND a."closedAt" IS NULL ${owner}
 ${learner ? Prisma.sql`AND (last_try."finishedAt" IS NULL OR last_try.number<a."attemptLimit")` : Prisma.empty}
 ), due AS (
 SELECT *,CASE WHEN running THEN 'running' WHEN "startsAt">${now} THEN 'upcoming' ELSE 'open' END AS state FROM windows WHERE deadline>${now}
 )
 SELECT id,title,"versionNumber",security,state,
 to_char("startsAt",'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "startsAt",
 to_char(deadline,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS deadline
 FROM due ORDER BY running DESC,(state='upcoming'),CASE WHEN state='upcoming' THEN due."startsAt" ELSE due.deadline END,id LIMIT 6`;
  const recent = await tx.$queryRaw`
 SELECT ${details},e.number,g.breakdown->>'percentage' AS score,
 to_char(${learner ? Prisma.sql`g."releasedAt"` : Prisma.sql`g."finalizedAt"`},'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS at
 FROM "AttemptGrade" g JOIN "ExamAttempt" e ON e.id=g."attemptId" AND e."organizationId"=g."organizationId"
 JOIN "AssignmentRecipient" r ON r."assignmentId"=e."assignmentId" AND r."membershipId"=e."membershipId" AND r."organizationId"=e."organizationId"
 JOIN "Assignment" a ON a.id=r."assignmentId" AND a."organizationId"=r."organizationId"
 JOIN "AssessmentVersion" v ON v.id=a."versionId" AND v."organizationId"=a."organizationId"
 JOIN "AssessmentDraft" d ON d.id=v."draftId" AND d."organizationId"=v."organizationId"
 WHERE g."organizationId"=${org} AND g."finalizedAt" IS NOT NULL AND e."finishedAt" IS NOT NULL AND r."removedAt" IS NULL AND a."cancelledAt" IS NULL ${owner}
 ${learner ? Prisma.sql`AND e."membershipId"=${m.id} AND g."releasedAt" IS NOT NULL` : Prisma.empty}
 ORDER BY at DESC,e.id LIMIT 4`;
  const common = { role, schedule, recent, timezone: m.organization.timezone };
  if (learner) {
    const submitted = await tx.examAttempt.count({
      where: {
        organizationId: org,
        membershipId: m.id,
        finishedAt: { not: null },
        recipient: { removedAt: null },
      },
    });
    return activityResponse.parse({ ...common, submitted });
  }
  // Keep dashboard refreshes independent of report paging and signal counts.
  const summary = await summarizeOutcomes(
    tx,
    rankedOutcomes(org, Prisma.sql`${startedAssignments(now)} ${owner}`),
  );
  const assessments = await tx.assessmentDraft.count({
    where: {
      organizationId: org,
      archivedAt: null,
      ...(role === "instructor" ? { ownerId: m.id } : {}),
    },
  });
  const members = await tx.membership.groupBy({
    by: ["role"],
    where: { organizationId: org, active: true, removedAt: null },
    _count: true,
  });
  const total = (key: string) =>
    members.find((row) => row.role === key)?._count ?? 0;
  return activityResponse.parse({
    ...common,
    assessments,
    learners: total("learner"),
    instructors: role === "admin" ? total("instructor") : null,
    eligible: summary.eligible,
    completed: summary.completed,
    passed: summary.passed,
    assessed: summary.assessed,
    pending: summary.pending,
    average: summary.average,
    monitor: canMonitor(m.organization.plan),
  });
}
