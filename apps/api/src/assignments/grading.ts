import { releaseGrade } from "./release.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { logger } from "../logger.js";
import { scoreAttempt } from "./scoring.js";

export function gradeSubmission(
  db: PrismaClient,
  organizationId: string,
  attemptId: string,
) {
  return db.$transaction(async (tx) => {
    // Keep computation and audit in the claim transaction. A crashed worker
    // leaves the submission due, and overlapping sweeps skip busy rows.
    const claimed = await tx.$queryRaw<
      { attemptId: string }[]
    >`SELECT "attemptId" FROM "AttemptGrade"
      WHERE "organizationId"=${organizationId} AND "attemptId"=${attemptId}
        AND "dueAt"<=${new Date()} FOR UPDATE SKIP LOCKED`;
    if (!claimed.length) return false;
    const attempt = await tx.examAttempt.findFirstOrThrow({
      where: {
        id: attemptId,
        organizationId,
        finishedAt: { not: null },
        gradingRequiredAt: { not: null },
      },
      select: {
        sequence: true,
        answers: true,
        recipient: {
          select: {
            assignment: {
              select: {
                version: { select: { questions: true, settings: true } },
              },
            },
          },
        },
      },
    });
    const breakdown = scoreAttempt(
      attempt.recipient.assignment.version,
      attempt,
    );
    const finalizedAt = breakdown.total === null ? null : new Date();
    await tx.attemptGrade.update({
      where: { attemptId, organizationId },
      data: { breakdown, dueAt: null, finalizedAt },
    });
    await tx.auditEvent.create({
      data: {
        organizationId,
        action: finalizedAt ? "grade.finalized" : "grade.reviewRequired",
        targetId: attemptId,
      },
    });
    if (finalizedAt) await releaseGrade(tx, { organizationId, attemptId });
    return true;
  });
}

export async function reconcileGrades(db: PrismaClient) {
  const due = await db.attemptGrade.findMany({
    where: { dueAt: { lte: new Date() } },
    select: { organizationId: true, attemptId: true, dueAt: true },
    orderBy: [{ dueAt: "asc" }, { attemptId: "asc" }],
    take: 50,
  });
  for (const { organizationId, attemptId, dueAt } of due) {
    try {
      await gradeSubmission(db, organizationId, attemptId);
    } catch {
      logger.error({ attemptId }, "Grading failed, retrying");
      await db.attemptGrade.updateMany({
        where: { organizationId, attemptId, dueAt },
        data: { dueAt: new Date(Date.now() + 60000) },
      });
    }
  }
}
