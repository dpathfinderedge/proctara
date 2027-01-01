import {
  supportLookup,
  supportOverview,
  supportResult,
} from "@proctara/contracts";
import { z } from "zod";
import type { Environment } from "../config.js";
import { denied } from "./errors.js";
import { platformTerms, verifyOperator } from "./platform.js";
import { audit, type Actor, type Tx } from "./tenancy.js";

type Snapshot = z.infer<typeof supportOverview>;
type Queues = Omit<
  Snapshot,
  | "asOf"
  | "periodEnd"
  | "expiryDueSince"
  | "oldestDeadline"
  | "latestPayment"
  | "sandbox"
> & {
  periodEnd: Date | null;
  expiryDueSince: Date | null;
  oldestDeadline: Date | null;
  latestPayment: Date | null;
};

async function testReconciliation(tx: Tx, id: string) {
  const [checks] = await tx.$queryRaw<
    {
      checkoutReviews: number;
      renewalReviews: number;
      invoiceReviews: number;
      nextCheck: Date | null;
    }[]
  >`
    SELECT
      (SELECT count(*)::float8 FROM "TestCheckout" WHERE "organizationId"=${id} AND state='review') AS "checkoutReviews",
      (SELECT count(*)::float8 FROM "TestRenewal" WHERE "organizationId"=${id} AND state IN ('attention','review')) AS "renewalReviews",
      (SELECT count(*)::float8 FROM "TestInvoice" WHERE "organizationId"=${id} AND state IN ('attention','unverified')) AS "invoiceReviews",
      least((SELECT min("nextCheck") FROM "TestCheckout" WHERE "organizationId"=${id}),
            (SELECT min("dueAt") FROM "TestRenewal" WHERE "organizationId"=${id})) AS "nextCheck"`;
  if (!checks) throw Error("Missing reconciliation summary");
  return { ...checks, nextCheck: checks.nextCheck?.toISOString() ?? null };
}

export async function investigate(
  tx: Tx,
  actor: Actor,
  input: unknown,
  environment: Environment["APP_ENV"],
) {
  await verifyOperator(tx, actor);
  const id = z.uuid().parse(input).toLowerCase();
  const at = new Date();
  // Report durable work due as of this read. A due item may already be claimed
  // by a worker and does not by itself establish a failure or delivery status.
  const [row] = await tx.$queryRaw<Queues[]>`
    WITH terms AS (${platformTerms(at)})
    SELECT t.id,t.name,t.access::text AS access,t.status AS state,coalesce(p.tier::text,'custom') AS tier,t."periodEnd",
      CASE WHEN o."periodEnd"<=${at} THEN o."periodEnd" END AS "expiryDueSince",
      (SELECT count(*)::float8 FROM "Invitation" WHERE "organizationId"=t.id AND "closedAt" IS NULL AND "expiresAt">${at}) AS invitations,
      exams.*,reports.*,payments.*,
      (SELECT count(*)::float8 FROM "AttemptGrade" WHERE "organizationId"=t.id AND "dueAt"<=${at}) AS "gradingDue",
      (SELECT count(*)::float8 FROM "AssignmentMessage" WHERE "organizationId"=t.id AND "processedAt" IS NULL AND "dueAt"<=${at}) AS "messagesDue",
      (SELECT count(*)::float8 FROM "SubscriptionDispatch" d JOIN "SubscriptionChange" c ON c.id=d."changeId"
        WHERE c."organizationId"=t.id AND d."dueAt"<=${at}) AS "noticeBatchesDue"
    FROM terms t JOIN "Organization" o ON o.id=t.id JOIN "Plan" p ON p.id=t."effectivePlan"
    CROSS JOIN LATERAL (
      SELECT
       (count(*) FILTER (WHERE "finishedAt" IS NULL AND deadline>${at}))::float8 AS live,
       (count(*) FILTER (WHERE "finishedAt" IS NULL AND deadline<=${at}))::float8 AS "finalizationDue",
       min(deadline) FILTER (WHERE "finishedAt" IS NULL AND deadline<=${at}) AS "oldestDeadline",
       (count(*) FILTER (WHERE "receiptDueAt"<=${at}))::float8 AS "receiptsDue"
      FROM "ExamAttempt" WHERE "organizationId"=t.id AND ("finishedAt" IS NULL OR "receiptDueAt"<=${at})
    ) exams
    CROSS JOIN LATERAL (
      SELECT
       (count(*) FILTER (WHERE state IN ('queued','processing')))::float8 AS "exportsPending",
       (count(*) FILTER (WHERE state='failed'))::float8 AS "exportsFailed"
      FROM "ReportExport" WHERE "organizationId"=t.id AND "expiresAt">${at}
    ) reports
    CROSS JOIN LATERAL (
      SELECT count(*)::float8 AS settled,max("paidAt") AS "latestPayment"
      FROM "SubscriptionPayment" WHERE "organizationId"=t.id
    ) payments
    WHERE t.id=${id}`;
  if (!row) throw denied();
  const result = supportOverview.parse({
    ...row,
    asOf: at.toISOString(),
    periodEnd: row.periodEnd?.toISOString() ?? null,
    expiryDueSince: row.expiryDueSince?.toISOString() ?? null,
    oldestDeadline: row.oldestDeadline?.toISOString() ?? null,
    latestPayment: row.latestPayment?.toISOString() ?? null,
    sandbox:
      environment === "test" || environment === "development"
        ? await testReconciliation(tx, id)
        : null,
  });
  await audit(tx, actor.user.id, null, "platform.support.viewed", id);
  return result;
}

type Kind = z.infer<typeof supportLookup>["kind"];

async function recordStatus(
  tx: Tx,
  organizationId: string,
  kind: Kind,
  id: string,
  at: Date,
) {
  if (kind === "attempt") {
    const row = await tx.examAttempt.findUnique({
      where: { organizationId_id: { organizationId, id } },
      select: {
        startedAt: true,
        deadline: true,
        finishedAt: true,
        receiptDueAt: true,
      },
    });
    return (
      row && {
        kind,
        state: row.finishedAt
          ? "submitted"
          : row.deadline <= at
            ? "due"
            : "live",
        startedAt: row.startedAt.toISOString(),
        deadline: row.deadline.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
        receiptDueAt: row.receiptDueAt?.toISOString() ?? null,
      }
    );
  }
  if (kind === "export") {
    const row = await tx.reportExport.findFirst({
      where: { organizationId, id, expiresAt: { gt: at } },
      select: {
        createdAt: true,
        expiresAt: true,
        state: true,
        attempts: true,
        dueAt: true,
        issue: true,
      },
    });
    return (
      row && {
        kind,
        state: row.state,
        attempts: row.attempts,
        issue: row.issue,
        createdAt: row.createdAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        retryAt:
          row.state === "queued" &&
          row.attempts > 0 &&
          row.dueAt < row.expiresAt
            ? row.dueAt.toISOString()
            : null,
      }
    );
  }
  const row = await tx.subscriptionPayment.findFirst({
    where: { organizationId, receiptId: id },
    select: {
      paidAt: true,
      periodStart: true,
      change: { select: { periodEnd: true } },
    },
  });
  return (
    row && {
      kind,
      paidAt: row.paidAt.toISOString(),
      periodStart: row.periodStart.toISOString(),
      periodEnd: row.change.periodEnd?.toISOString(),
    }
  );
}

export async function lookupRecord(
  tx: Tx,
  actor: Actor,
  subject: unknown,
  input: unknown,
) {
  await verifyOperator(tx, actor);
  const organizationId = z.uuid().parse(subject).toLowerCase();
  const { kind, reference } = supportLookup.parse(input);
  const workspace = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { id: true },
  });
  if (!workspace) throw denied();
  const at = new Date();
  const record = await recordStatus(
    tx,
    organizationId,
    kind,
    reference.toLowerCase(),
    at,
  );
  const result = supportResult.parse({ asOf: at.toISOString(), record });
  await audit(
    tx,
    actor.user.id,
    null,
    `platform.support.${kind}.${record ? "matched" : "missing"}`,
    organizationId,
  );
  return result;
}
