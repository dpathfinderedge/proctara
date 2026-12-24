import type { PrismaClient } from "../generated/prisma/client.js";
import { author } from "../assessments/drafts.js";
import type { Tx, Actor } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { enqueueMail } from "../identity/mail.js";
import type { Environment } from "../config.js";
import { logger } from "../logger.js";
import { submissionMessage } from "./submissions.js";
import { read } from "./service.js";

type Key = { organizationId: string; attemptId: string };
function conflict(): never {
  throw new IdentityError(
    409,
    "RELEASE_CONFLICT",
    "Refresh the submission and check its grade and release policy.",
  );
}

// Callers hold the grade row lock through grading, manual publication or a worker claim.
export async function releaseGrade(
  tx: Tx,
  key: Key,
  manual?: { userId: string; revision: number },
  edited = false,
) {
  const grade = await tx.attemptGrade.findFirstOrThrow({
    where: key,
    select: {
      finalizedAt: true,
      releasedAt: true,
      revisions: {
        orderBy: { revision: "desc" },
        take: 1,
        select: { revision: true },
      },
      attempt: {
        select: {
          recipient: {
            select: {
              assignment: { select: { release: true, releaseAt: true } },
            },
          },
        },
      },
    },
  });
  if (!grade.finalizedAt) {
    if (manual) conflict();
    return false;
  }
  const { release, releaseAt } = grade.attempt.recipient.assignment;
  const correction = !!grade.releasedAt;
  if (correction && !edited) return false;
  const now = new Date();
  if (!correction) {
    if (
      manual &&
      (release !== "manual" ||
        manual.revision !== (grade.revisions[0]?.revision ?? 0))
    )
      conflict();
    if (release === "manual" && !manual) return false;
    if (release === "scheduled" && (!releaseAt || releaseAt > now)) {
      if (!releaseAt) conflict();
      await tx.attemptGrade.update({
        where: key,
        data: { releaseDueAt: releaseAt },
      });
      return false;
    }
    if (!["immediate", "manual", "scheduled"].includes(release)) conflict();
  }
  const recipient = await submissionMessage(tx, key.attemptId);
  await tx.attemptGrade.update({
    where: key,
    data: {
      releaseDueAt: null,
      releasedAt: grade.releasedAt ?? now,
      correction,
      resultMailDueAt: recipient ? now : null,
    },
  });
  await tx.auditEvent.create({
    data: {
      organizationId: key.organizationId,
      targetId: key.attemptId,
      actorId: manual?.userId ?? null,
      action: correction ? "result.corrected" : "result.released",
    },
  });
  if (recipient)
    await tx.notice.create({
      data: { userId: recipient.userId, message: resultText(correction) },
    });
  return true;
}
function resultText(correction: boolean) {
  return correction
    ? "Your published result was updated. Open My Assessments to review it."
    : "Your result is available in My Assessments.";
}
export async function publishResult(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
  attemptId: string,
  revision: number,
) {
  const { organizationId } = await read(
    tx,
    await author(tx, actor),
    assignmentId,
  );
  const rows = await tx.$queryRaw<
    { attemptId: string }[]
  >`SELECT g."attemptId" FROM "AttemptGrade" g JOIN "ExamAttempt" e ON e.id=g."attemptId" AND e."organizationId"=g."organizationId"
 WHERE g."organizationId"=${organizationId} AND g."attemptId"=${attemptId} AND e."assignmentId"=${assignmentId} FOR UPDATE OF g`;
  if (!rows.length) throw denied();
  await releaseGrade(
    tx,
    { organizationId, attemptId },
    { userId: actor.user.id, revision },
  );
  return { released: true };
}

export async function reconcileResults(db: PrismaClient, env: Environment) {
  for (const field of ["releaseDueAt", "resultMailDueAt"] as const) {
    const rows = await db.attemptGrade.findMany({
      where: { [field]: { lte: new Date() } },
      select: {
        organizationId: true,
        attemptId: true,
        releaseDueAt: true,
        resultMailDueAt: true,
        correction: true,
      },
      orderBy: [{ [field]: "asc" }, { attemptId: "asc" }],
      take: 50,
    });
    for (const row of rows) {
      const key = {
        organizationId: row.organizationId,
        attemptId: row.attemptId,
      };
      const where = { ...key, [field]: row[field] };
      try {
        await db.$transaction(async (tx) => {
          const claim = await tx.attemptGrade.updateMany({
            where,
            data: { [field]: null },
          });
          if (!claim.count) return;
          if (field === "releaseDueAt") {
            await releaseGrade(tx, key);
            return;
          }
          const recipient = await submissionMessage(tx, row.attemptId);
          if (recipient)
            await enqueueMail(tx, env.AUTH_SECRET, {
              to: recipient.to,
              submissionAttemptId: row.attemptId,
              subject: row.correction
                ? "Assessment result updated"
                : "Assessment result available",
              text:
                resultText(row.correction) +
                "\n\n" +
                env.WEB_ORIGIN +
                recipient.path,
            });
        });
      } catch {
        logger.error(
          { attemptId: row.attemptId, field },
          "Result processing failed, retrying",
        );
        await db.attemptGrade.updateMany({
          where,
          data: { [field]: new Date(Date.now() + 60000) },
        });
      }
    }
  }
}
