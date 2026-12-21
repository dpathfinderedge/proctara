import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { expect } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { principal, type Actor } from "../src/identity/tenancy.js";
import { liveAssignments, monitor } from "../src/assignments/service.js";
import { progressRoom } from "../src/assignments/live.js";

// The exam integration fixture already has two recipients. Commit only the
// extra waiting learners so independent PostgreSQL connections can see them.
export async function withWaitingRoster<T>(
  db: PrismaClient,
  organizationId: string,
  assignmentId: string,
  run: (ids: string[]) => Promise<T>,
) {
  const ids = Array.from({ length: 998 }, () => randomUUID());
  await db.$transaction(async (tx) => {
    await tx.user.createMany({
      data: ids.map((id) => ({
        id,
        name: "Waiting learner",
        email: id + "@example.test",
        emailVerified: true,
      })),
    });
    await tx.membership.createMany({
      data: ids.map((id) => ({
        id,
        userId: id,
        organizationId,
        role: "learner" as const,
      })),
    });
    await tx.assignmentRecipient.createMany({
      data: ids.map((membershipId) => ({
        membershipId,
        organizationId,
        assignmentId,
      })),
    });
  });
  try {
    return await run(ids);
  } finally {
    await db.$transaction(async (tx) => {
      await tx.assignmentRecipient.deleteMany({
        where: { organizationId, assignmentId, membershipId: { in: ids } },
      });
      await tx.membership.deleteMany({
        where: { organizationId, id: { in: ids } },
      });
      await tx.user.deleteMany({ where: { id: { in: ids } } });
    });
  }
}

export async function duringRefresh<T>(
  db: PrismaClient,
  teacher: Actor,
  assignmentId: string,
  learnerId: string,
  action: "save" | "submit",
  write: () => Promise<T>,
) {
  const organizationId = teacher.activeOrganizationId;
  if (!organizationId) throw Error("Missing instructor workspace");
  return withWaitingRoster(db, organizationId, assignmentId, async () => {
    const options = { isolationLevel: "RepeatableRead" as const };
    const result = await db.$transaction(async (tx) => {
      const actor = await principal(tx, teacher.id);
      await progressRoom(tx, teacher.id, {
        organizationId,
        assignmentId,
        userId: teacher.user.id,
      });
      await liveAssignments(tx, actor, {});
      const read = () => monitor(tx, actor, assignmentId, { filter: "active" });
      const before = await read();
      expect(before.counts).toMatchObject({
        all: 1000,
        active: 1,
        submitted: 0,
        waiting: 999,
      });
      expect(before.items).toMatchObject([
        { id: learnerId, attempt: { answered: action === "save" ? 0 : 1 } },
      ]);

      // Keep the snapshot open until both independent commands commit.
      // Holding the workspace write lock here would block them until timeout.
      const start = performance.now();
      const [response, during] = await Promise.all([write(), read()]);
      const elapsed = performance.now() - start;
      const after = await read();
      for (const page of [during, after]) {
        expect(page.counts).toEqual(before.counts);
        expect(page.items).toEqual(before.items);
      }
      console.log("Monitoring overlap ms", action, Math.round(elapsed));
      return response;
    }, options);

    const current = await db.$transaction(
      (tx) =>
        monitor(tx, teacher, assignmentId, {
          filter: action === "save" ? "active" : "submitted",
        }),
      options,
    );
    expect(current.items).toMatchObject([
      {
        id: learnerId,
        attempt: {
          answered: 1,
          state: action === "save" ? "inProgress" : "manual",
        },
      },
    ]);
    expect(current.counts.submitted).toBe(action === "save" ? 0 : 1);
    return result;
  });
}
