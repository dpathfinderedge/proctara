import { randomInt } from "node:crypto";
import { z } from "zod";
import {
  draftSettings,
  examAnswer,
  examState,
  type examCommand,
} from "@proctara/contracts";
import { fileLimits, publicationQuestions } from "../assessments/questions.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { instructions, learnerScope, receipt } from "./learner.js";

const questions = publicationQuestions(fileLimits);
const sequence = z.array(
  z.object({ index: z.int(), options: z.array(z.int()) }),
);
const answers = z.record(z.string(), examAnswer);
type Answer = z.infer<typeof examAnswer>;
type Command = z.infer<typeof examCommand>;
function conflict(
  message = "This attempt changed. Return to instructions and resume.",
): never {
  throw new IdentityError(409, "EXAM_CONFLICT", message);
}
function order(length: number, shuffle: boolean) {
  const values = Array.from({ length }, (_, i) => i);
  if (shuffle)
    for (let i = length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      const left = values[i],
        right = values[j];
      if (left === undefined || right === undefined)
        throw Error("Invalid sequence");
      values[i] = right;
      values[j] = left;
    }
  return values;
}
function required<T>(value: T | undefined) {
  if (value === undefined) throw Error("Invalid published question sequence");
  return value;
}
function present(value: Answer | undefined) {
  return typeof value === "string" ? !!value.trim() : !!value?.length;
}

export async function exam(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
  input: Command,
) {
  // Workspace lock orders eligibility changes, admissions, saves and instructor closure.
  const { organizationId, membershipId } = await learnerScope(tx, actor);
  const scope = { organizationId, membershipId, assignmentId };
  await tx.$queryRaw`SELECT id FROM "ExamAttempt" WHERE "organizationId"=${organizationId}
 AND "assignmentId"=${assignmentId} AND "membershipId"=${membershipId} AND "finishedAt" IS NULL FOR UPDATE`;
  const info = await instructions(tx, actor, assignmentId);
  let row = await tx.examAttempt.findFirst({
    where: { ...scope, number: input.number },
  });
  if (row?.finishedAt) return receipt(row);
  if (row && row.deadline <= new Date()) {
    return receipt(
      await tx.examAttempt.update({
        where: { id: row.id },
        data: { outcome: "expired", finishedAt: row.deadline },
      }),
    );
  }
  if (info.window !== "available" || info.security !== "standard")
    throw denied();
  if (
    !row &&
    (input.action !== "start" ||
      input.number !== info.used + 1 ||
      info.current ||
      input.number > info.attemptLimit)
  )
    conflict("No new attempt is available. Refresh your instructions.");
  const { clientId } = input;
  const owner = { sessionId: actor.id, clientId };
  if (
    row &&
    input.action !== "resume" &&
    (row.clientId !== clientId || row.sessionId !== actor.id)
  )
    conflict("Another window controls this attempt. Resume from instructions.");
  const { version } = await tx.assignment.findUniqueOrThrow({
    where: { id: assignmentId, organizationId },
    select: { version: { select: { questions: true, settings: true } } },
  });
  const items = questions.parse(version.questions);
  const settings = draftSettings.parse(version.settings);
  if (!row) {
    if (items.some((q) => q.image || q.type === "file"))
      conflict(
        "This version needs private files. Entry is unavailable and no attempt was used.",
      );
    const layout = order(items.length, settings.shuffleQuestions).map(
      (index) => {
        const q = required(items[index]);
        return {
          index,
          options:
            q.type === "choice"
              ? order(q.options.length, settings.shuffleOptions)
              : [],
        };
      },
    );
    const startedAt = new Date();
    const durationEnd = new Date(
      startedAt.getTime() + info.durationMinutes * 60000,
    );
    const deadline = new Date(
      Math.min(+durationEnd, Date.parse(info.deadline)),
    );
    if (deadline <= startedAt) throw denied();
    await tx.$executeRaw`UPDATE "ExamAttempt" SET "finishedAt"="deadline","outcome"='expired'
 WHERE "organizationId"=${organizationId} AND "assignmentId"=${assignmentId} AND "membershipId"=${membershipId}
 AND "finishedAt" IS NULL AND "deadline"<=${startedAt}`;
    row = await tx.examAttempt.create({
      data: {
        ...scope,
        ...owner,
        number: input.number,
        startedAt,
        durationEnd,
        deadline,
        sequence: layout,
      },
    });
    await audit(tx, actor.user.id, organizationId, "attempt.started", row.id);
  }
  const layout = sequence.parse(row.sequence);
  const saved = answers.parse(row.answers);
  const questionAt = (position: number) => {
    const slot = required(layout[position]);
    const q = required(items[slot.index]);
    const options =
      q.type === "choice"
        ? slot.options.map((i) => required(q.options[i]).label)
        : q.type === "boolean"
          ? ["True", "False"]
          : [];
    return {
      prompt: q.prompt,
      type: q.type,
      required: q.required,
      options,
      multiple: q.type === "choice" && q.multiple,
    };
  };
  const { position, revision, id } = row;
  const current = questionAt(position);
  const now = new Date();
  if (row.deadline <= now)
    return receipt(
      await tx.examAttempt.update({
        where: { id },
        data: { finishedAt: row.deadline, outcome: "expired" },
      }),
    );
  if (input.action !== "read" && input.action !== "start") {
    const retry =
      input.action === "save" &&
      input.position === position &&
      revision === input.revision + 1 &&
      JSON.stringify(input.answer) === JSON.stringify(saved[position]);
    if (revision !== input.revision && !retry) conflict();
    const increment = { revision: { increment: 1 } };
    if (input.action === "resume") {
      row = await tx.examAttempt.update({
        where: { id },
        data: { ...increment, ...owner },
      });
      await audit(tx, actor.user.id, organizationId, "attempt.resumed", id);
    } else if (input.action === "save" && !retry) {
      const a = input.answer;
      if (
        input.position !== position ||
        (typeof a === "string"
          ? current.options.length > 0 ||
            (current.type === "gap" && a.length > 1000)
          : !current.options.length ||
            (!current.multiple && a.length > 1) ||
            new Set(a).size !== a.length ||
            a.some((i) => i >= current.options.length))
      )
        conflict("Invalid answer for this question.");
      saved[position] = a;
      row = await tx.examAttempt.update({
        where: { id },
        data: { ...increment, answers: saved },
      });
    } else if (input.action === "move") {
      if (
        input.position >= layout.length ||
        (info.navigation === "forward" &&
          (input.position !== position + 1 ||
            (current.required && !present(saved[position]))))
      )
        conflict("Complete this question before moving forward.");
      row = await tx.examAttempt.update({
        where: { id },
        data: { ...increment, position: input.position },
      });
    } else if (input.action === "submit") {
      if (
        layout.some(
          (slot, i) =>
            required(items[slot.index]).required && !present(saved[i]),
        )
      )
        conflict("Answer every required question before submitting.");
      const result = await tx.examAttempt.update({
        where: { id },
        data: { finishedAt: now, outcome: "manual" },
      });
      await audit(tx, actor.user.id, organizationId, "attempt.submitted", id);
      return receipt(result);
    }
  }
  // Display indexes only. Never copy private fields or instructor-defined option IDs.
  const question = questionAt(row.position);
  return examState.parse({
    state: "active",
    id,
    number: row.number,
    revision: row.revision,
    deadline: row.deadline.toISOString(),
    serverTime: new Date().toISOString(),
    position: row.position,
    total: layout.length,
    question,
    answer: saved[row.position] ?? (question.options.length ? [] : ""),
    answered: Object.keys(saved)
      .filter((k) => present(saved[k]))
      .map(Number),
  });
}
