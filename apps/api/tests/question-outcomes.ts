import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type {
  Assignment,
  PrismaClient,
} from "../src/generated/prisma/client.js";
import type { Actor } from "../src/identity/tenancy.js";
import { createDraft, changeDraft } from "../src/assessments/drafts.js";
import { publish } from "../src/assessments/versions.js";
import { scoreAttempt } from "../src/assignments/scoring.js";
import { performance } from "../src/assignments/performance.js";

// Use a deterministic reverse order so even a non-shuffled CI run will catch
// mistaking an attempt position for a published question number.
export async function checkShuffledOutcomes(
  db: PrismaClient,
  teacher: Actor,
  template: Assignment,
  membershipId: string,
) {
  const { organizationId } = template;
  const questions = Array.from({ length: 16 }, (_, i) => ({
    type: "boolean" as const,
    prompt: "Statement " + (i + 1),
    correct: true,
    required: false,
    marks: 1,
  }));
  const version = await db.$transaction(async (tx) => {
    const draft = await createDraft(tx, teacher, "Reversed questions");
    await changeDraft(tx, teacher, draft.id, {
      action: "questions",
      input: { revision: 1, questions },
    });
    const published = await publish(tx, teacher, draft.id, 2);
    return tx.assessmentVersion.findUniqueOrThrow({
      where: { id: published.id },
    });
  });
  const assignment = await db.assignment.create({
    data: {
      ...template,
      id: randomUUID(),
      versionId: version.id,
      reviewHash: randomUUID(),
    },
  });
  await db.assignmentRecipient.create({
    data: { organizationId, assignmentId: assignment.id, membershipId },
  });
  const sequence = questions
    .map((_, index) => ({ index, options: [] }))
    .reverse();
  const answers = { 0: [0], 1: [], 15: [1] };
  const attempt = await db.examAttempt.create({
    data: {
      organizationId,
      assignmentId: assignment.id,
      membershipId,
      number: 1,
      startedAt: assignment.startsAt,
      deadline: assignment.endsAt,
      durationEnd: assignment.endsAt,
      finishedAt: new Date(),
      outcome: "manual",
      sessionId: randomUUID(),
      clientId: randomUUID(),
      sequence,
      answers,
    },
  });
  await db.attemptGrade.create({
    data: {
      organizationId,
      attemptId: attempt.id,
      finalizedAt: new Date(),
      breakdown: scoreAttempt(version, attempt),
    },
  });
  const page = (page: number) =>
    db.$transaction((tx) =>
      performance(tx, teacher, {
        versionId: version.id,
        group: "question",
        page,
      }),
    );
  const first = await page(1);
  expect(first.more).toBe(true);
  expect(first.questions).toHaveLength(15);
  expect(first.questions?.[0]).toMatchObject({
    number: 1,
    answered: 1,
    omitted: 0,
    zero: 1,
    average: 0,
  });
  expect(first.questions?.[14]).toMatchObject({
    number: 15,
    answered: 0,
    omitted: 1,
    zero: 1,
  });
  expect(await page(2)).toMatchObject({
    more: false,
    summary: first.summary,
    questions: [{ number: 16, answered: 1, omitted: 0, full: 1, average: 100 }],
  });
}
