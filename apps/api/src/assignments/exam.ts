import type { Environment } from "../config.js";
import { storage } from "../files/storage.js";
import { imageFor, answerFiles, changeFile, mediaEnv } from "./exam-files.js";
import { finalize } from "./finalization.js";
import { recordSignal } from "./browser.js";
import { canMonitor } from "../identity/entitlements.js";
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
const answers = z.record(
  z.string(),
  z.union([examAnswer, z.array(z.uuid()).min(1).max(3)]),
);
type Answer = z.infer<typeof examAnswer> | string[];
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
  env?: Environment,
) {
  // Workspace lock orders eligibility changes, admissions, saves and instructor closure.
  const { organizationId, membershipId } = await learnerScope(tx, actor);
  // A tab can outlive a change of account. Never resolve its attempt number
  // against a different learner, even when both were assigned this exam.
  if (input.expectedUserId !== actor.user.id) throw denied();
  const scope = { organizationId, membershipId, assignmentId };
  await tx.$queryRaw`SELECT id FROM "ExamAttempt" WHERE "organizationId"=${organizationId}
 AND "assignmentId"=${assignmentId} AND "membershipId"=${membershipId} AND "finishedAt" IS NULL FOR UPDATE`;
  const info = await instructions(tx, actor, assignmentId, env);
  const recorded = async (id: string) =>
    receipt(
      await tx.examAttempt.findUniqueOrThrow({
        where: { id, ...scope },
        select: {
          id: true,
          number: true,
          outcome: true,
          finishedAt: true,
          gradingRequiredAt: true,
        },
      }),
    );
  let row = await tx.examAttempt.findFirst({
    where: { ...scope, number: input.number },
  });
  if (row?.finishedAt) return receipt(row);
  if (row && row.deadline <= new Date()) {
    await finalize(tx, { kind: "expired", ...scope });
    return recorded(row.id);
  }
  if (info.window !== "available") throw denied();
  const webcam = info.security === "webcam";
  if (webcam && (!info.capturePolicy || (row && !row.evidenceEnabled)))
    conflict("Webcam entry is unavailable. Refresh your instructions.");
  const monitored = info.security === "browser" || webcam;
  if (input.action === "start" || input.action === "resume") {
    if (
      JSON.stringify(input.confirmedCapture) !==
      JSON.stringify(info.capturePolicy)
    )
      conflict("Review and confirm the current camera policy before entering.");
  }
  if (monitored && (input.action === "start" || input.action === "resume")) {
    if (
      !info.browserControls.length ||
      JSON.stringify(input.confirmedControls) !==
        JSON.stringify(info.browserControls)
    )
      conflict("Review and confirm the browser rules before entering.");
    if (!row) {
      const org = await tx.organization.findUniqueOrThrow({
        where: { id: organizationId },
        select: { plan: true },
      });
      if (webcam && !org.plan.capabilities.includes("webcamProctoring"))
        conflict("Webcam proctoring is unavailable. Contact your instructor.");
      if (!canMonitor(org.plan))
        conflict(
          "Browser proctoring is unavailable. Contact your instructor for an alternative.",
        );
    }
  }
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
  ) {
    // Revoke camera access in the displaced window on its next reconciliation.
    if (row.evidenceEnabled) throw denied();
    conflict("Another window controls this attempt. Resume from instructions.");
  }
  const { version } = await tx.assignment.findUniqueOrThrow({
    where: { id: assignmentId, organizationId },
    select: {
      version: { select: { questions: true, settings: true, draftId: true } },
    },
  });
  const items = questions.parse(version.questions);
  const settings = draftSettings.parse(version.settings);
  if (!row) {
    if (webcam || items.some((q) => q.image || q.type === "file"))
      storage(mediaEnv(env)).close();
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
    if (info.used) await finalize(tx, { kind: "expired", ...scope }, startedAt);
    row = await tx.examAttempt.create({
      data: {
        ...scope,
        ...owner,
        number: input.number,
        startedAt,
        ...(info.capturePolicy
          ? {
              evidenceEnabled: true,
              captureIntervalSeconds: info.capturePolicy.intervalSeconds,
              retentionHours: info.capturePolicy.retentionHours,
            }
          : {}),
        lastContactAt: monitored ? startedAt : null,
        durationEnd,
        deadline,
        sequence: layout,
      },
    });
    await audit(tx, actor.user.id, organizationId, "attempt.started", row.id);
  }
  if (monitored) {
    const contact = new Date();
    if (row.lastContactAt && +contact - +row.lastContactAt > 45000)
      await recordSignal(tx, organizationId, row.id, "connectionGap");
    if (
      input.action === "resume" &&
      (row.clientId !== clientId || row.sessionId !== actor.id) &&
      row.lastContactAt &&
      +contact - +row.lastContactAt <= 30000
    )
      await recordSignal(tx, organizationId, row.id, "takeover");
    if (!row.lastContactAt || +contact - +row.lastContactAt >= 5000)
      await tx.examAttempt.update({
        where: { id: row.id },
        data: { lastContactAt: contact },
      });
  }
  const layout = sequence.parse(row.sequence);
  const saved = answers.parse(row.answers);
  const sourceAt = (position: number) =>
    required(items[required(layout[position]).index]);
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
      ...(q.type === "file"
        ? {
            limits: {
              maxFiles: q.maxFiles,
              maxBytesPerFile: q.maxBytesPerFile,
              allowedTypes: q.allowedTypes,
            },
          }
        : {}),
    };
  };
  const { position, revision, id } = row;
  const current = questionAt(position);
  const fileScope = (position: number) => ({
    organizationId,
    ownerId: actor.user.id,
    attemptId: id,
    position,
  });
  let upload: { id: string; url: string } | undefined;
  if (
    current.type === "file" &&
    (input.action === "move" || input.action === "submit")
  ) {
    const files = await answerFiles(tx, fileScope(position));
    if (files.some((f) => !f.attached))
      conflict("Attach or discard pending uploads before continuing.");
  }
  const missingRequired = () =>
    layout.flatMap((slot, i) =>
      required(items[slot.index]).required && !present(saved[i]) ? [i] : [],
    );
  const now = new Date();
  if (row.deadline <= now) {
    await finalize(tx, { kind: "expired", ...scope }, now);
    return recorded(row.id);
  }
  if (input.action !== "read" && input.action !== "start") {
    const retry =
      revision === input.revision + 1 &&
      ((input.action === "save" &&
        input.position === position &&
        JSON.stringify(input.answer) === JSON.stringify(saved[position])) ||
        (input.action === "flag" &&
          input.position === position &&
          row.flagged.includes(position) === input.flagged));
    if (revision !== input.revision && !retry) conflict();
    const increment = { revision: { increment: 1 } };
    if ("file" in input || "assetId" in input) {
      if (!current.limits) throw denied();
      upload = await changeFile(
        tx,
        actor,
        mediaEnv(env),
        fileScope(position),
        current.limits,
        input,
      );
      const attached = (await answerFiles(tx, fileScope(position)))
        .filter((f) => f.attached)
        .map((f) => f.id);
      if (attached.length) saved[position] = attached;
      else delete saved[position];
      if (row.deadline <= new Date())
        conflict("Time has expired. Check your submission receipt.");
      row = await tx.examAttempt.update({
        where: { id },
        data: { ...increment, answers: saved },
      });
    } else if (input.action === "resume") {
      row = await tx.examAttempt.update({
        where: { id },
        data: { ...increment, ...owner },
      });
      await audit(tx, actor.user.id, organizationId, "attempt.resumed", id);
    } else if (input.action === "save" && !retry) {
      const a = input.answer;
      if (
        current.type === "file" ||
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
    } else if (input.action === "flag") {
      if (info.navigation !== "free" || input.position !== position)
        conflict(
          "You can only flag the current question in a free navigation exam.",
        );
      if (row.flagged.includes(position) !== input.flagged) {
        const flagged = input.flagged
          ? [...row.flagged, position].sort((a, b) => a - b)
          : row.flagged.filter((i) => i !== position);
        row = await tx.examAttempt.update({
          where: { id },
          data: { ...increment, flagged },
        });
      }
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
      if (missingRequired().length)
        conflict("Answer every required question before submitting.");
      await finalize(
        tx,
        { kind: "manual", organizationId, id, actorId: actor.user.id },
        now,
      );
      return recorded(id);
    }
  }
  // Display indexes only. Never copy private fields or instructor-defined option IDs.
  const question = questionAt(row.position);
  const source = sourceAt(row.position);
  const image = source.image
    ? await imageFor(
        tx,
        mediaEnv(env),
        organizationId,
        version.draftId,
        source.image,
      )
    : undefined;
  const files =
    source.type === "file"
      ? await answerFiles(tx, fileScope(row.position))
      : [];
  return examState.parse({
    state: "active",
    id,
    number: row.number,
    revision: row.revision,
    deadline: row.deadline.toISOString(),
    serverTime: new Date().toISOString(),
    position: row.position,
    total: layout.length,
    flagged: row.flagged,
    missingRequired: info.navigation === "free" ? missingRequired() : [],
    question: { ...question, image },
    files,
    upload,
    answer:
      source.type === "file"
        ? ""
        : (saved[row.position] ?? (question.options.length ? [] : "")),
    answered: Object.keys(saved)
      .filter((k) => present(saved[k]))
      .map(Number),
  });
}
