import { gradingPage, type gradingQuery } from "@proctara/contracts";
import type { z } from "zod";
import { readAuthor } from "../assessments/drafts.js";
import type { Actor, Tx } from "../identity/tenancy.js";
import { denied } from "../identity/errors.js";
import { read } from "./service.js";

const pageSize = 20;
export async function gradingQueue(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
  { after, filter }: z.infer<typeof gradingQuery>,
) {
  const context = await readAuthor(tx, actor);
  const { organizationId } = await read(tx, context, assignmentId);
  const scope = {
    organizationId,
    assignmentId,
    finishedAt: { not: null },
    gradingRequiredAt: { not: null },
  };
  // Anchor pagination to immutable submission time even if the worker changes the cursor's status.
  const anchor = after
    ? await tx.examAttempt.findFirst({
        where: { ...scope, id: after },
        select: { finishedAt: true },
      })
    : null;
  if (after && !anchor?.finishedAt) throw denied();
  const rows = await tx.examAttempt.findMany({
    where: {
      ...scope,
      ...(after && anchor?.finishedAt
        ? {
            OR: [
              { finishedAt: { lt: anchor.finishedAt } },
              { finishedAt: anchor.finishedAt, id: { lt: after } },
            ],
          }
        : {}),
      grade:
        filter === "pending"
          ? { dueAt: { not: null } }
          : filter === "review"
            ? { dueAt: null, finalizedAt: null }
            : filter === "graded"
              ? { finalizedAt: { not: null } }
              : { isNot: null },
    },
    orderBy: [{ finishedAt: "desc" }, { id: "desc" }],
    take: pageSize + 1,
    select: {
      id: true,
      number: true,
      finishedAt: true,
      grade: { select: { dueAt: true, finalizedAt: true } },
      recipient: {
        select: {
          membership: {
            select: { user: { select: { name: true, email: true } } },
          },
        },
      },
    },
  });
  return gradingPage.parse({
    items: rows
      .slice(0, pageSize)
      .map(({ id, number, finishedAt, grade, recipient }) => ({
        id,
        number,
        submittedAt: finishedAt?.toISOString(),
        learner: recipient.membership.user.name,
        email: recipient.membership.user.email,
        status: grade?.finalizedAt
          ? "graded"
          : grade?.dueAt
            ? "pending"
            : "review",
      })),
    next: rows.length > pageSize ? rows[pageSize - 1]?.id : null,
  });
}
