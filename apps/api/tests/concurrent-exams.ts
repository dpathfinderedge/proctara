import { gradingQueue } from "../src/assignments/grading-queue.js";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { expect } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { principal, type Actor } from "../src/identity/tenancy.js";
import { monitor } from "../src/assignments/service.js";
import { exam } from "../src/assignments/exam.js";
import { withWaitingRoster } from "./monitoring-overlap.js";

// Drain pending transactions even when one fails, before removing any fixture.
async function all<T>(tasks: Promise<T>[]) {
  const results = await Promise.allSettled(tasks);
  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

export async function concurrentExams(
  db: PrismaClient,
  teacher: Actor,
  assignmentId: string,
) {
  const organizationId = teacher.activeOrganizationId;
  if (!organizationId) throw Error("Missing instructor workspace");
  await withWaitingRoster(db, organizationId, assignmentId, async (ids) => {
    const learners = ids.slice(0, 100).map((id, index) => ({
      id,
      sessionId: randomUUID(),
      clientId: randomUUID(),
      answer: [index % 2],
    }));
    const where = {
      organizationId,
      assignmentId,
      membershipId: { in: learners.map((l) => l.id) },
    };
    await db.session.createMany({
      data: learners.map((l) => ({
        id: l.sessionId,
        userId: l.id,
        activeOrganizationId: organizationId,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
      })),
    });
    const run = (
      l: (typeof learners)[number],
      action: "start" | "save" | "read" | "submit",
      waits?: number[],
    ) => {
      const requested = performance.now();
      return db.$transaction(async (tx) => {
        waits?.push(performance.now() - requested);
        const actor = await principal(tx, l.sessionId);
        const scope = { clientId: l.clientId, expectedUserId: l.id, number: 1 };
        if (action === "save")
          return exam(tx, actor, assignmentId, {
            ...scope,
            action,
            revision: 0,
            position: 0,
            answer: l.answer,
          });
        if (action === "submit" || action === "read")
          return exam(tx, actor, assignmentId, {
            ...scope,
            action,
            revision: 1,
          });
        return exam(tx, actor, assignmentId, { ...scope, action, revision: 0 });
      });
    };
    try {
      for (const action of ["start", "save", "read", "submit"] as const) {
        const start = performance.now();
        const responses = await db.$transaction(
          async (tx) => {
            const read = () =>
              monitor(tx, teacher, assignmentId, { filter: "active" });
            const before = await read();
            // One existing attempt belongs to the enclosing exam fixture.
            expect(before.counts.active).toBe(
              action === "start" ? 1 : learners.length + 1,
            );
            const waits: number[] = [];
            const results = await all(
              learners.map((l) => run(l, action, waits)),
            ).finally(() => {
              console.log(
                "Exam transactions acquired",
                action,
                waits.length,
                "max wait ms",
                Math.round(Math.max(0, ...waits)),
              );
            });
            const after = await read();
            expect(after.counts).toEqual(before.counts);
            expect(after.items).toEqual(before.items);
            return results;
          },
          { isolationLevel: "RepeatableRead" },
        );
        console.log(
          "Concurrent exams ms",
          learners.length,
          action,
          Math.round(performance.now() - start),
        );
        expect(new Set(responses.map((row) => row.id)).size).toBe(
          learners.length,
        );
        if (action === "save") {
          // A held learner transaction must exclude instructor closure and
          // same-recipient commands, while another learner can still proceed.
          const [first, second] = learners;
          if (!first || !second) throw Error("Missing learners");
          await db.$transaction(async (tx) => {
            await exam(tx, await principal(tx, first.sessionId), assignmentId, {
              action: "save",
              expectedUserId: first.id,
              clientId: first.clientId,
              number: 1,
              revision: 0,
              position: 0,
              answer: first.answer,
            });
            expect(
              await db.$queryRaw`SELECT id FROM "Organization"
              WHERE id=${organizationId} FOR UPDATE SKIP LOCKED`,
            ).toEqual([]);
            expect(
              await db.$queryRaw`SELECT "membershipId" FROM "AssignmentRecipient"
              WHERE "organizationId"=${organizationId} AND "assignmentId"=${assignmentId}
                AND "membershipId"=${first.id} FOR UPDATE SKIP LOCKED`,
            ).toEqual([]);
            await expect(run(second, "save")).resolves.toMatchObject({
              answer: second.answer,
              revision: 1,
            });
          });
        }
        const board = await db.$transaction(
          async (tx) => {
            const filter = action === "submit" ? "submitted" : "active";
            const board = await monitor(tx, teacher, assignmentId, { filter });
            const items = [...board.items];
            let after = board.next;
            while (after) {
              const page = await monitor(tx, teacher, assignmentId, {
                filter,
                after,
              });
              if (page.next && page.next <= after)
                throw Error("Roster cursor did not advance");
              items.push(...page.items);
              after = page.next;
            }
            expect(new Set(items.map((item) => item.id)).size).toBe(
              board.counts[filter],
            );
            expect(items).toHaveLength(board.counts[filter]);
            return { ...board, items };
          },
          { isolationLevel: "RepeatableRead" },
        );
        expect(board.counts).toMatchObject({
          all: 1000,
          waiting: 999 - learners.length,
          active: action === "submit" ? 1 : learners.length + 1,
          submitted: action === "submit" ? learners.length : 0,
        });
        for (const [index, learner] of learners.entries()) {
          const item = board.items.find((row) => row.id === learner.id);
          expect(item?.attempt?.answered).toBe(action === "start" ? 0 : 1);
          if (action === "save" || action === "read")
            expect(responses[index]).toMatchObject({
              answer: learner.answer,
              revision: 1,
            });
          if (action === "submit")
            expect(responses[index]).toMatchObject({ outcome: "manual" });
        }
      }
      const receipts = await all(learners.map((l) => run(l, "submit")));
      const attempts = await db.examAttempt.findMany({ where });
      expect(attempts).toHaveLength(learners.length);
      const audits = await db.auditEvent.findMany({
        where: {
          organizationId,
          action: "attempt.submitted",
          targetId: { in: attempts.map((a) => a.id) },
        },
      });
      expect(audits).toHaveLength(learners.length);
      expect(
        await db.attemptGrade.count({
          where: {
            organizationId,
            attemptId: { in: attempts.map((a) => a.id) },
            dueAt: { not: null },
          },
        }),
      ).toBe(learners.length);
      const queued = new Set<string>();
      let after: string | undefined;
      do {
        const page = await db.$transaction((tx) =>
          gradingQueue(tx, teacher, assignmentId, { filter: "pending", after }),
        );
        expect(page.items.length).toBeLessThanOrEqual(20);
        for (const item of page.items) {
          expect(item.status).toBe("pending");
          expect(queued.has(item.id)).toBe(false);
          queued.add(item.id);
        }
        after = page.next ?? undefined;
      } while (after);
      for (const attempt of attempts) expect(queued.has(attempt.id)).toBe(true);
      for (const [index, l] of learners.entries()) {
        const id = receipts[index]?.id;
        expect(attempts.find((row) => row.id === id)).toMatchObject({
          membershipId: l.id,
          sessionId: l.sessionId,
          answers: { "0": l.answer },
          outcome: "manual",
          gradingRequiredAt: expect.any(Date),
          receiptDueAt: expect.any(Date),
        });
        expect(audits.find((row) => row.targetId === id)?.actorId).toBe(l.id);
      }
    } finally {
      await db.$transaction(async (tx) => {
        const attempts = await tx.examAttempt.findMany({
          where,
          select: { id: true },
        });
        await tx.auditEvent.deleteMany({
          where: {
            organizationId,
            targetId: { in: attempts.map((a) => a.id) },
            actorId: { in: learners.map((l) => l.id) },
            action: { in: ["attempt.started", "attempt.submitted"] },
          },
        });
        await tx.attemptGrade.deleteMany({
          where: {
            organizationId,
            attemptId: { in: attempts.map((a) => a.id) },
          },
        });
        await tx.examAttempt.deleteMany({ where });
      });
    }
  });
}
