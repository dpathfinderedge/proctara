import {
  directoryPageSize,
  usageQuery,
  usageReport,
} from "@proctara/contracts";
import { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { platformTerms, verifyOperator } from "./platform.js";
import { audit, type Actor, type Tx } from "./tenancy.js";

const ordering = {
  starts: Prisma.sql`starts DESC, lower(name), id`,
  storage: Prisma.sql`storage DESC, lower(name), id`,
  learners: Prisma.sql`learners DESC, lower(name), id`,
  name: Prisma.sql`lower(name), id`,
};

export async function platformUsage(tx: Tx, actor: Actor, input: unknown) {
  await verifyOperator(tx, actor);
  const {
    q,
    tier,
    days = "30",
    page = "1",
    sort = "starts",
  } = usageQuery.parse(input);
  const at = new Date();
  const from = new Date(at);
  from.setUTCHours(0, 0, 0, 0);
  from.setUTCDate(from.getUTCDate() - Number(days) + 1);
  const orgId =
    q && z.uuid().safeParse(q).success ? q.toLowerCase() : undefined;
  const search = orgId
    ? Prisma.sql`AND t.id=${orgId}`
    : q
      ? Prisma.sql`AND position(lower(${q}) in lower(t.name))>0`
      : Prisma.empty;
  const plan = Prisma.sql`coalesce(p.tier::text,'custom')`;
  // Aggregate each resource before joining. A learner with several attempts or
  // assets still uses one seat. Historical activity uses the current workspace filter.
  const [row] = await tx.$queryRaw<
    { total: number; current: unknown; daily: unknown; items: unknown }[]
  >`
    WITH terms AS (${platformTerms(at)}), scope AS (
      SELECT t.id,t.name,${plan} AS tier,
        jsonb_build_object('members',p."memberLimit",'assessments',p."assessmentLimit",
          'cohorts',p."cohortLimit",'questions',p."bankLimit",'concurrentAttempts',p."concurrentAttemptLimit",
          'storage',p."storageLimitBytes"::text) AS limits
      FROM terms t JOIN "Plan" p ON p.id=t."effectivePlan" WHERE true ${search}
        ${tier && tier !== "all" ? Prisma.sql`AND ${plan}=${tier}` : Prisma.empty}
    ), starts_by_day AS (
      SELECT e."organizationId" AS id,e."startedAt"::date AS day,count(*) AS starts,
        count(*) FILTER (WHERE a.security IN ('browser','webcam')) AS monitored,
        count(*) FILTER (WHERE e."evidenceEnabled") AS webcam
      FROM "ExamAttempt" e JOIN scope s ON s.id=e."organizationId"
      JOIN "Assignment" a ON a."organizationId"=e."organizationId" AND a.id=e."assignmentId"
      WHERE e."startedAt" BETWEEN ${from} AND ${at}
      GROUP BY e."organizationId",e."startedAt"::date
    ), activity AS (
      SELECT id,sum(starts) AS starts,sum(monitored) AS monitored,sum(webcam) AS webcam
      FROM starts_by_day GROUP BY id
    ), daily AS (
      SELECT day,sum(starts) AS starts,sum(monitored) AS monitored,sum(webcam) AS webcam
      FROM starts_by_day GROUP BY day
    ), seats AS (
      SELECT m."organizationId" AS id,count(*) AS members,
        count(*) FILTER (WHERE role='admin') AS admins,
        count(*) FILTER (WHERE role='instructor') AS instructors,
        count(*) FILTER (WHERE role='learner') AS learners
      FROM "Membership" m JOIN scope s ON s.id=m."organizationId" WHERE active GROUP BY m."organizationId"
    ), files AS (
      SELECT f."organizationId" AS id,sum(bytes) AS storage,
        sum(bytes) FILTER (WHERE purpose='evidence') AS evidence
      FROM "PrivateAsset" f JOIN scope s ON s.id=f."organizationId" WHERE "sourceId" IS NULL GROUP BY f."organizationId"
    ), live AS (
      SELECT e."organizationId" AS id,count(*) AS attempts
      FROM "ExamAttempt" e JOIN scope s ON s.id=e."organizationId"
      WHERE "finishedAt" IS NULL AND deadline>${at} GROUP BY e."organizationId"
    ), assessments AS (
      SELECT d."organizationId" AS id,count(*) AS drafts
      FROM "AssessmentDraft" d JOIN scope s ON s.id=d."organizationId" WHERE "archivedAt" IS NULL GROUP BY d."organizationId"
    ), bank AS (
      SELECT b."organizationId" AS id,count(*) AS questions
      FROM "BankQuestion" b JOIN scope s ON s.id=b."organizationId" WHERE "archivedAt" IS NULL GROUP BY b."organizationId"
    ), groups_used AS (
      SELECT c."organizationId" AS id,count(*) AS cohorts
      FROM "Cohort" c JOIN scope s ON s.id=c."organizationId" WHERE "archivedAt" IS NULL GROUP BY c."organizationId"
    ), usage AS (
      SELECT s.id,s.name,s.tier,s.limits,coalesce(members,0) AS members,coalesce(admins,0) AS admins,
        coalesce(instructors,0) AS instructors,coalesce(learners,0) AS learners,coalesce(attempts,0) AS live,
        coalesce(drafts,0) AS assessments,coalesce(questions,0) AS questions,coalesce(cohorts,0) AS cohorts,
        coalesce(storage,0) AS storage,coalesce(evidence,0) AS evidence,
        coalesce(starts,0) AS starts,coalesce(monitored,0) AS monitored,coalesce(webcam,0) AS webcam
      FROM scope s LEFT JOIN seats USING(id) LEFT JOIN files USING(id) LEFT JOIN live USING(id)
        LEFT JOIN assessments USING(id) LEFT JOIN bank USING(id) LEFT JOIN groups_used USING(id)
        LEFT JOIN activity USING(id)
    ), page AS (
      SELECT * FROM usage ORDER BY ${ordering[sort]}
      LIMIT ${directoryPageSize} OFFSET ${(Number(page) - 1) * directoryPageSize}
    )
    SELECT count(*)::float8 AS total,
      jsonb_build_object(
        'members',coalesce(sum(members),0),'admins',coalesce(sum(admins),0),
        'instructors',coalesce(sum(instructors),0),'learners',coalesce(sum(learners),0),
        'assessments',coalesce(sum(assessments),0),'questions',coalesce(sum(questions),0),
        'cohorts',coalesce(sum(cohorts),0),'concurrentAttempts',coalesce(sum(live),0),
        'storage',coalesce(sum(storage),0)::text,'evidenceBytes',coalesce(sum(evidence),0)::text
      ) AS current,
      (SELECT jsonb_agg(jsonb_build_object(
          'date',to_char(d,'YYYY-MM-DD'),'starts',coalesce(starts,0),
          'monitored',coalesce(monitored,0),'webcam',coalesce(webcam,0)) ORDER BY d)
        FROM generate_series(${from.toISOString().slice(0, 10)}::timestamp,
          ${at.toISOString().slice(0, 10)}::timestamp,interval '1 day') d
        LEFT JOIN daily ON daily.day=d::date) AS daily,
      (SELECT coalesce(jsonb_agg(jsonb_build_object(
        'id',id,'name',name,'tier',tier,'limits',limits,
        'starts',starts,'monitored',monitored,'webcam',webcam,
        'usage',jsonb_build_object(
          'members',members,'admins',admins,'instructors',instructors,'learners',learners,
          'assessments',assessments,'questions',questions,'cohorts',cohorts,'concurrentAttempts',live,
          'storage',storage::text,'evidenceBytes',evidence::text)
        ) ORDER BY ${ordering[sort]}),'[]'::jsonb) FROM page) AS items
    FROM usage`;
  const result = usageReport.parse({ ...row, asOf: at.toISOString() });
  await audit(
    tx,
    actor.user.id,
    null,
    "platform.usage.viewed",
    orgId && result.total ? orgId : "report",
  );
  return result;
}
