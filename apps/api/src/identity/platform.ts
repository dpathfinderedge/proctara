import { platformOverview } from "@proctara/contracts";
import { Prisma } from "../generated/prisma/client.js";
import { denied } from "./errors.js";
import { audit, requirePlatform, type Actor, type Tx } from "./tenancy.js";

// Called only by the operator CLI. Revocation must never reopen bootstrap.
export async function grantFirstOperator(tx: Tx, email: string) {
  await tx.$executeRaw`LOCK TABLE "PlatformPrivilege" IN EXCLUSIVE MODE`;
  if (
    (await tx.platformPrivilege.count()) ||
    (await tx.auditEvent.findFirst({
      where: { action: "platform.bootstrap" },
      select: { id: true },
    }))
  )
    throw Error("Platform bootstrap already completed.");
  const [user] = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM "User" u JOIN "TwoFactor" f ON f."userId"=u.id
    WHERE u.email=${email.toLowerCase()} AND u."emailVerified" AND NOT u.disabled
      AND u."twoFactorEnabled" AND f.verified LIMIT 1 FOR UPDATE OF u, f`;
  if (!user)
    throw Error(
      "An active, verified account with enrolled two-factor authentication is required.",
    );
  await tx.platformPrivilege.create({ data: { userId: user.id } });
  await tx.session.deleteMany({ where: { userId: user.id } });
  await tx.auditEvent.create({
    data: { action: "platform.bootstrap", targetId: user.id },
  });
}

export async function verifyOperator(tx: Tx, actor: Actor) {
  requirePlatform(actor);
  // Hold privilege and factor records until the protected operation commits.
  const [grant] = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM "PlatformPrivilege" p JOIN "User" u ON u.id=p."userId"
    JOIN "TwoFactor" f ON f."userId"=u.id JOIN "Session" s ON s."userId"=u.id
    WHERE u.id=${actor.user.id} AND u."emailVerified" AND NOT u.disabled
      AND u."twoFactorEnabled" AND f.verified AND s.id=${actor.id}
      AND s."secondFactorVerified" AND s."expiresAt" > ${new Date()}
    LIMIT 1 FOR SHARE OF p,u,f,s`;
  if (!grant) throw denied();
}

// An expired term is already Free even if reconciliation is still queued.
export function platformTerms(at: Date) {
  return Prisma.sql`
    SELECT id, name, "createdAt", access,
      CASE WHEN "periodEnd" <= ${at} THEN NULL ELSE "periodEnd" END AS "periodEnd",
      CASE WHEN "periodEnd" <= ${at} THEN NULL ELSE "priceId" END AS "priceId",
      CASE WHEN "periodEnd" <= ${at} THEN 'free' ELSE "planId" END AS "effectivePlan",
      CASE WHEN "planId"='free' OR "periodEnd" <= ${at} THEN 'free'
        ELSE COALESCE("subscriptionState"::text,'manual') END AS status
    FROM "Organization"`;
}

export async function operatorOverview(tx: Tx, actor: Actor) {
  await verifyOperator(tx, actor);
  const at = new Date();
  const since = new Date(at.getTime() - 30 * 86400000);
  // One database snapshot. Apply expiry at read time even when the worker lags.
  const [counts] = await tx.$queryRaw<Record<string, number>[]>`
    WITH terms AS (${platformTerms(at)})
    SELECT count(*)::float8 AS organizations,
      (count(*) FILTER (WHERE status='free'))::float8 AS free,
      (count(*) FILTER (WHERE status='trial'))::float8 AS trials,
      (count(*) FILTER (WHERE status='active'))::float8 AS active,
      (count(*) FILTER (WHERE status='cancelling'))::float8 AS cancelling,
      (count(*) FILTER (WHERE status='pastDue'))::float8 AS "pastDue",
      (count(*) FILTER (WHERE status='manual'))::float8 AS manual,
      (SELECT count(*)::float8 FROM "SubscriptionPayment" WHERE "paidAt" BETWEEN ${since} AND ${at}) AS payments,
      (SELECT count(*)::float8 FROM "ExamAttempt" WHERE "finishedAt" IS NULL AND deadline > ${at}) AS exams,
      (SELECT count(*)::float8 FROM "ExamAttempt" WHERE "finishedAt" IS NULL AND deadline <= ${at}) AS overdue,
      (SELECT count(*)::float8 FROM "MailDelivery" WHERE attempts > 1) AS "mailRetries"
    FROM terms`;
  const result = platformOverview.parse({
    name: "Platform administration",
    asOf: at.toISOString(),
    ...counts,
  });
  await audit(tx, actor.user.id, null, "platform.overview", "overview");
  return result;
}
