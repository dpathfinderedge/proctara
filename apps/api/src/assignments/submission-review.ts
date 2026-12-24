import { highest } from "./results.js";
import { releaseGrade } from "./release.js";
import { z } from "zod";
import {
  gradeReview,
  gradeChange,
  draftSettings,
  type gradeEdit,
  type answerAccess,
} from "@proctara/contracts";
import { author, readAuthor } from "../assessments/drafts.js";
import { fileLimits, publicationQuestions } from "../assessments/questions.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import type { Environment } from "../config.js";
import { storage } from "../files/storage.js";
import { assetKey } from "../files/assets.js";
import { answers, sequence } from "./attempt-data.js";
import { summarize } from "./scoring.js";
import { read } from "./service.js";

const breakdown = z.object({
  feedback: z.string().default(""),
  items: z.array(
    z.object({
      index: z.int(),
      maximum: z.number().positive(),
      awarded: z.number().nonnegative().nullable(),
      feedback: z.string().default(""),
    }),
  ),
});
function conflict(message: string): never {
  throw new IdentityError(409, "GRADE_CONFLICT", message);
}
export async function reviewSubmission(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
  attemptId: string,
  edit?: z.infer<typeof gradeEdit>,
): Promise<z.infer<typeof gradeReview>> {
  const context = await (edit ? author : readAuthor)(tx, actor);
  const { organizationId, release } = await read(tx, context, assignmentId);
  const where = { organizationId, attemptId };
  const grade = await tx.attemptGrade.findFirst({
    where: { ...where, attempt: { assignmentId, finishedAt: { not: null } } },
    select: {
      dueAt: true,
      breakdown: true,
      releasedAt: true,
      finalizedAt: true,
      revisions: {
        orderBy: { revision: "desc" },
        take: 20,
        select: {
          revision: true,
          reason: true,
          actorId: true,
          changes: true,
          createdAt: true,
        },
      },
      attempt: {
        select: {
          membershipId: true,
          answers: true,
          sequence: true,
          number: true,
          recipient: {
            select: {
              membership: {
                select: { user: { select: { name: true, id: true } } },
              },
              assignment: {
                select: {
                  version: { select: { settings: true, questions: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!grade) throw denied();
  if (grade.dueAt)
    conflict("Automatic grading is still running. Refresh the queue shortly.");
  const { attempt, revisions } = grade;
  const revision = revisions[0]?.revision ?? 0;
  const data = breakdown.parse(grade.breakdown);
  const { version } = attempt.recipient.assignment;
  const { passingPercent } = draftSettings.parse(version.settings);
  if (edit) {
    if (edit.revision !== revision)
      conflict("This grade changed. Reload the submission before saving.");
    const changes = [];
    if (edit.question) {
      const { position, awarded } = edit.question;
      const item = data.items[position];
      if (!item || awarded === null || awarded > item.maximum)
        throw new IdentityError(
          400,
          "INVALID_MARK",
          "Enter a mark between zero and the question maximum.",
        );
      if (awarded === item.awarded && edit.feedback === item.feedback)
        conflict("Change the mark or feedback before saving.");
      changes.push({ position, previous: item.awarded, awarded });
      item.awarded = awarded;
      item.feedback = edit.feedback;
    } else {
      if (edit.feedback === data.feedback)
        conflict("Change the overall feedback before saving.");
      data.feedback = edit.feedback;
    }
    const result = summarize(data.items, passingPercent);
    const finalizedAt =
      result.total === null ? null : (grade.finalizedAt ?? new Date());
    await tx.gradeRevision.create({
      data: {
        ...where,
        actorId: actor.user.id,
        revision: revision + 1,
        reason: edit.reason,
        changes,
      },
    });
    await tx.attemptGrade.update({
      where: { ...where },
      data: { breakdown: { ...result, feedback: data.feedback }, finalizedAt },
    });
    await audit(
      tx,
      actor.user.id,
      organizationId,
      finalizedAt && !grade.finalizedAt ? "grade.finalized" : "grade.updated",
      attemptId,
    );
    if (finalizedAt) await releaseGrade(tx, where, undefined, true);
    return reviewSubmission(tx, actor, assignmentId, attemptId);
  }
  const questions = publicationQuestions(fileLimits).parse(version.questions);
  const layout = sequence.parse(attempt.sequence);
  const saved = answers.parse(attempt.answers);
  const learner = attempt.recipient.membership.user;
  const files = await tx.privateAsset.findMany({
    where: {
      ...where,
      ownerId: learner.id,
      purpose: "answer",
      state: "ready",
      attached: true,
    },
    select: { id: true, fileName: true, position: true },
    take: layout.length * 3,
  });
  const names = new Map(files.map((f) => [f.id, f]));
  const actors = await tx.user.findMany({
    where: { id: { in: revisions.map((r) => r.actorId) } },
    select: { id: true, name: true },
  });
  const items = data.items.map(
    ({ index, maximum, awarded, feedback }, position) => {
      const q = questions[index],
        slot = layout[position];
      if (!q || !slot || slot.index !== index || q.marks !== maximum)
        throw Error("Inconsistent grade");
      const value = saved[position];
      const response =
        typeof value === "string"
          ? [value]
          : q.type === "file"
            ? []
            : z
                .array(z.int())
                .parse(value ?? [])
                .map((i) => {
                  if (q.type === "boolean") return i === 0 ? "True" : "False";
                  const original = slot.options[i];
                  const option =
                    q.type === "choice" && original !== undefined
                      ? q.options[original]
                      : undefined;
                  if (!option) throw Error("Invalid selection");
                  return option.label;
                });
      const attachments =
        q.type === "file"
          ? z
              .array(z.uuid())
              .parse(value ?? [])
              .map((id) => {
                const file = names.get(id);
                if (!file || file.position !== position) throw denied();
                return { id, name: file.fileName ?? "Answer file" };
              })
          : [];
      return {
        maximum,
        awarded,
        feedback,
        prompt: q.prompt,
        type: q.type,
        response,
        files: attachments,
      };
    },
  );
  return gradeReview.parse({
    ...summarize(items, passingPercent),
    best:
      (
        await highest(
          tx,
          organizationId,
          attempt.membershipId,
          [assignmentId],
          false,
        )
      ).get(assignmentId) ?? null,
    released: !!grade.releasedAt,
    release,
    learner: learner.name,
    number: attempt.number,
    revision,
    feedback: data.feedback,
    history: revisions.map((r) => ({
      revision: r.revision,
      actor:
        actors.find((a) => a.id === r.actorId)?.name ?? "Former instructor",
      createdAt: r.createdAt.toISOString(),
      reason: r.reason,
      changes: z.array(gradeChange).parse(r.changes),
    })),
  });
}
export async function grantAnswer(
  tx: Tx,
  actor: Actor,
  env: Environment,
  assignmentId: string,
  attemptId: string,
  input: z.infer<typeof answerAccess>,
) {
  const context = await author(tx, actor);
  const { organizationId } = await read(tx, context, assignmentId);
  const file = await tx.privateAsset.findFirst({
    where: {
      ...input,
      organizationId,
      attemptId,
      attached: true,
      state: "ready",
      purpose: "answer",
      attempt: { assignmentId, finishedAt: { not: null } },
    },
    select: {
      ownerId: true,
      attempt: {
        select: {
          answers: true,
          recipient: { select: { membership: { select: { userId: true } } } },
        },
      },
    },
  });
  if (
    !file?.attempt ||
    file.ownerId !== file.attempt.recipient.membership.userId
  )
    throw denied();
  const ids = z
    .array(z.uuid())
    .safeParse(answers.parse(file.attempt.answers)[input.position]);
  if (!ids.success || !ids.data.includes(input.id)) throw denied();
  await audit(tx, actor.user.id, organizationId, "grade.fileAccess", input.id);
  const store = storage(env);
  try {
    return { url: await store.download(assetKey(input.id, true), 30, true) };
  } finally {
    store.close();
  }
}
