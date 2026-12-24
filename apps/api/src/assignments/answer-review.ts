import { z } from "zod";
import { author } from "../assessments/drafts.js";
import { fileLimits, publicationQuestions } from "../assessments/questions.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { answers, sequence } from "./attempt-data.js";
import { read } from "./service.js";

const questions = publicationQuestions(fileLimits);
export function selectedResponse(
  q: z.infer<typeof questions>[number],
  options: number[],
  value: unknown,
) {
  if (typeof value === "string") return [value];
  if (q.type === "file") return [];
  return z
    .array(z.int())
    .parse(value ?? [])
    .map((i) => {
      if (q.type === "boolean") return i === 0 ? "True" : "False";
      const original = options[i];
      const option =
        q.type === "choice" && original !== undefined
          ? q.options[original]
          : undefined;
      if (!option) throw Error("Invalid selection");
      return option.label;
    });
}

// Recheck all versions on every read, including scheduled deliveries and extensions.
async function blocked(tx: Tx, organizationId: string, draftId: string) {
  const now = new Date();
  return tx.assignment.findFirst({
    where: {
      organizationId,
      version: { draftId },
      cancelledAt: null,
      closedAt: null,
      OR: [{ endsAt: { gt: now } }, { extendedUntil: { gt: now } }],
    },
    select: { id: true },
  });
}
export async function setReview(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
  attemptId: string,
  enabled: boolean,
) {
  const { organizationId, version } = await read(
    tx,
    await author(tx, actor),
    assignmentId,
  );
  const where = { organizationId, attemptId };
  const grade = await tx.attemptGrade.findFirst({
    where: { ...where, releasedAt: { not: null }, attempt: { assignmentId } },
    select: { answerReview: true },
  });
  if (!grade) throw denied();
  if (enabled && (await blocked(tx, organizationId, version.draftId)))
    throw new IdentityError(
      409,
      "REVIEW_BLOCKED",
      "Answer review requires all assignments for this assessment to finish first.",
    );
  if (grade.answerReview !== enabled) {
    await tx.attemptGrade.update({ where, data: { answerReview: enabled } });
    await audit(
      tx,
      actor.user.id,
      organizationId,
      enabled ? "result.reviewEnabled" : "result.reviewDisabled",
      attemptId,
    );
  }
  return { enabled };
}
export async function ownAnswers(
  tx: Tx,
  owner: { organizationId: string; membershipId: string },
  id: string,
  draftId: string,
) {
  if (await blocked(tx, owner.organizationId, draftId)) return null;
  const attempt = await tx.examAttempt.findFirst({
    where: {
      ...owner,
      id,
      recipient: { removedAt: null },
      grade: { releasedAt: { not: null }, answerReview: true },
    },
    select: {
      answers: true,
      sequence: true,
      recipient: {
        select: {
          assignment: { select: { version: { select: { questions: true } } } },
        },
      },
    },
  });
  if (!attempt) throw denied();
  const source = questions.parse(
    attempt.recipient.assignment.version.questions,
  );
  const saved = answers.parse(attempt.answers);
  return sequence
    .parse(attempt.sequence)
    .map(({ index, options }, position) => {
      const q = source[index];
      if (!q) throw Error("Invalid question order");
      const value = saved[position];
      return {
        prompt: q.prompt,
        response:
          q.type === "file"
            ? z
                .array(z.uuid())
                .parse(value ?? [])
                .map((_, i) => "Submitted file " + (i + 1))
            : selectedResponse(q, options, value),
      };
    });
}
