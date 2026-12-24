import { ownAnswers } from "./answer-review.js";
import { z } from "zod";
import {
  bestScore,
  resultDetail,
  resultPage,
  draftSettings,
  type resultQuery,
} from "@proctara/contracts";
import { Prisma } from "../generated/prisma/client.js";
import { denied } from "../identity/errors.js";
import { readWorkspace, type Tx, type Actor } from "../identity/tenancy.js";

async function scope(tx: Tx, actor: Actor) {
  if (!actor.activeOrganizationId) throw denied();
  const member = await readWorkspace(tx, actor, actor.activeOrganizationId);
  if (member.role !== "learner" || member.removedAt) throw denied();
  return { membershipId: member.id, organizationId: member.organizationId };
}

// Compare exact totals within one pinned assignment. Never rank by rounded percentages.
export async function highest(
  tx: Tx,
  organizationId: string,
  membershipId: string,
  ids: string[],
  releasedOnly: boolean,
) {
  if (!ids.length) return new Map<string, z.infer<typeof bestScore>>();
  const rows =
    await tx.$queryRaw<unknown>`SELECT DISTINCT ON (e."assignmentId") e."assignmentId",e.number,
 g.breakdown->>'total' AS total,g.breakdown->>'maximum' AS maximum
 FROM "ExamAttempt" e JOIN "AttemptGrade" g ON g."attemptId"=e.id AND g."organizationId"=e."organizationId"
 WHERE e."organizationId"=${organizationId} AND e."membershipId"=${membershipId} AND e."assignmentId" IN (${Prisma.join(ids)})
 AND g."finalizedAt" IS NOT NULL AND (${releasedOnly} = false OR g."releasedAt" IS NOT NULL)
 ORDER BY e."assignmentId",(g.breakdown->>'total')::numeric DESC,e.number ASC`;
  return new Map(
    z
      .array(bestScore.extend({ assignmentId: z.uuid() }))
      .parse(rows)
      .map(({ assignmentId, ...score }) => [assignmentId, score]),
  );
}
export async function results(
  tx: Tx,
  actor: Actor,
  { after, assignmentId }: z.infer<typeof resultQuery>,
) {
  const owner = await scope(tx, actor);
  const where = {
    ...owner,
    recipient: { removedAt: null },
    finishedAt: { not: null },
    ...(assignmentId ? { assignmentId } : {}),
  };
  const anchor = after
    ? await tx.examAttempt.findFirst({
        where: { ...where, id: after },
        select: { finishedAt: true },
      })
    : null;
  if (after && !anchor?.finishedAt) throw denied();
  const rows = await tx.examAttempt.findMany({
    where: {
      ...where,
      ...(after && anchor?.finishedAt
        ? {
            OR: [
              { finishedAt: { lt: anchor.finishedAt } },
              { finishedAt: anchor.finishedAt, id: { lt: after } },
            ],
          }
        : {}),
    },
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    take: 21,
    select: {
      id: true,
      assignmentId: true,
      number: true,
      finishedAt: true,
      grade: { select: { releasedAt: true, finalizedAt: true } },
      recipient: {
        select: {
          assignment: { select: { version: { select: { settings: true } } } },
        },
      },
    },
  });
  const page = rows.slice(0, 20);
  const scores = await highest(
    tx,
    owner.organizationId,
    owner.membershipId,
    page.map((r) => r.assignmentId),
    true,
  );
  return resultPage.parse({
    items: page.map((row) => ({
      id: row.id,
      assignmentId: row.assignmentId,
      title: draftSettings.parse(row.recipient.assignment.version.settings)
        .title,
      number: row.number,
      finishedAt: row.finishedAt?.toISOString(),
      status: row.grade?.releasedAt
        ? "released"
        : row.grade?.finalizedAt
          ? "awaiting"
          : "pending",
      best: scores.get(row.assignmentId) ?? null,
    })),
    next: rows.length > 20 ? rows[19]?.id : null,
  });
}
export async function result(tx: Tx, actor: Actor, id: string) {
  const owner = await scope(tx, actor);
  const row = await tx.examAttempt.findFirst({
    where: {
      ...owner,
      id,
      finishedAt: { not: null },
      recipient: { removedAt: null },
      grade: { releasedAt: { not: null }, finalizedAt: { not: null } },
    },
    select: {
      number: true,
      grade: {
        select: { answerReview: true, releasedAt: true, breakdown: true },
      },
      recipient: {
        select: {
          assignment: {
            select: { version: { select: { draftId: true, settings: true } } },
          },
        },
      },
    },
  });
  if (!row?.grade?.releasedAt) throw denied();
  return resultDetail.parse({
    id,
    number: row.number,
    title: draftSettings.parse(row.recipient.assignment.version.settings).title,
    releasedAt: row.grade.releasedAt.toISOString(),
    review: row.grade.answerReview
      ? await ownAnswers(
          tx,
          owner,
          id,
          row.recipient.assignment.version.draftId,
        )
      : null,
    score: row.grade.breakdown,
  });
}
