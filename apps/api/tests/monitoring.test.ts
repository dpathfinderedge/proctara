import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { expect, test } from "vitest";
import { sessionQuery } from "../src/assignments/monitoring.js";
import { monitor } from "../src/assignments/service.js";
import { readEnvironment } from "../src/config.js";
import { principal, type Tx } from "../src/identity/tenancy.js";
import { services } from "../src/services.js";

async function seed(tx: Tx) {
  const now = Date.now();
  const startsAt = new Date(now - 1800000);
  const endsAt = new Date(now + 1800000);
  const organizationId = randomUUID();
  const teacher = randomUUID();
  const learners = Array.from({ length: 1000 }, () => randomUUID()).sort();
  await tx.user.createMany({
    data: [teacher, ...learners].map((id) => ({
      id,
      name: "Roster fixture",
      email: id + "@example.test",
      emailVerified: true,
    })),
  });
  const plan = await tx.plan.create({
    data: {
      id: randomUUID(),
      capabilities: ["browserProctoring", "webcamProctoring"],
    },
  });
  await tx.organization.create({
    data: {
      id: organizationId,
      name: "Roster fixture",
      registrationKey: randomUUID(),
      createdBy: teacher,
      planId: plan.id,
    },
  });
  await tx.membership.createMany({
    data: [teacher, ...learners].map((id) => ({
      id,
      userId: id,
      organizationId,
      role: id === teacher ? ("instructor" as const) : ("learner" as const),
    })),
  });
  await tx.session.create({
    data: {
      id: teacher,
      userId: teacher,
      activeOrganizationId: organizationId,
      token: randomUUID(),
      expiresAt: endsAt,
    },
  });
  const settings = {
    title: "Roster fixture",
    instructions: "",
    durationMinutes: 60,
    passingPercent: null,
    shuffleQuestions: false,
    shuffleOptions: false,
  };
  const draft = await tx.assessmentDraft.create({
    data: { organizationId, ownerId: teacher, ...settings },
  });
  const question = randomUUID();
  const version = await tx.assessmentVersion.create({
    data: {
      organizationId,
      draftId: draft.id,
      number: 1,
      revision: 1,
      settings,
      questions: [{ id: question, marks: 1 }],
      questionCount: 1,
      totalMarks: 1,
    },
  });
  const { id: assignmentId } = await tx.assignment.create({
    data: {
      organizationId,
      versionId: version.id,
      startsAt,
      endsAt,
      attemptLimit: 2,
      instructions: "",
      navigation: "free",
      security: "webcam",
      browserControls: ["focus"],
      release: "manual",
      reviewHash: randomUUID(),
    },
  });
  await tx.assignmentRecipient.createMany({
    data: learners.map((membershipId) => ({
      membershipId,
      organizationId,
      assignmentId,
    })),
  });

  // Interleave states across cursor boundaries. Every fifth learner is waiting.
  const attempts = learners.flatMap((membershipId, index) => {
    const group = index % 5;
    if (group === 4) return [];
    return [
      {
        organizationId,
        assignmentId,
        membershipId,
        id: randomUUID(),
        number: 1,
        startedAt: startsAt,
        durationEnd: endsAt,
        deadline: endsAt,
        sessionId: randomUUID(),
        clientId: randomUUID(),
        sequence: [question],
        evidenceEnabled: true,
        lastContactAt: new Date(now - (group === 1 ? 90000 : 0)),
        finishedAt: group === 3 ? new Date(now) : null,
        outcome: group === 3 ? "manual" : null,
      },
    ];
  });
  await tx.examAttempt.createMany({ data: attempts });
  // Only metadata is needed to exercise the real review query.
  await tx.$executeRaw`
    INSERT INTO "BrowserSignal" (id, "organizationId", "attemptId", kind, "recordedAt")
    SELECT gen_random_uuid()::text, a."organizationId", a.id, 'snapshot',
      a."startedAt" + n * interval '1 minute'
    FROM "ExamAttempt" a CROSS JOIN generate_series(1,20) n
    WHERE a."assignmentId"=${assignmentId} AND a."organizationId"=${organizationId}`;
  const alerts = attempts
    .filter((_, i) => i % 4 < 2)
    .map(({ id }) => ({
      id: randomUUID(),
      organizationId,
      attemptId: id,
      kind: "hidden",
    }));
  await tx.browserSignal.createMany({ data: alerts });
  await tx.signalReview.createMany({
    data: alerts
      .filter((_, i) => i % 2 === 1)
      .flatMap(({ id }) =>
        ["followUp", "cleared"].map((decision, i) => ({
          organizationId,
          signalId: id,
          reviewerId: teacher,
          revision: i + 1,
          decision,
          note: "Fixture",
        })),
      ),
  });
  return { actor: await principal(tx, teacher), assignmentId, learners };
}

test("monitoring keeps counts and filters stable across a large roster", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Expected isolated test services");
  const deps = services(env);
  const rollback = new Error("Roll back roster fixture");
  try {
    await deps.db
      .$transaction(
        async (tx) => {
          const { actor, assignmentId, learners } = await seed(tx);
          if (!actor.activeOrganizationId) throw Error("Missing workspace");
          const sql = sessionQuery(
            actor.activeOrganizationId,
            assignmentId,
            new Date(),
            {},
            20,
          );
          const plan = await tx.$queryRaw<
            { "QUERY PLAN": string }[]
          >`EXPLAIN (ANALYZE, TIMING OFF) ${sql}`;
          for (const row of plan) {
            const line = row["QUERY PLAN"];
            if (line.includes("actual rows") || line.includes("Execution Time"))
              console.log("Roster SQL", line);
          }
          const times: number[] = [];
          for (const filter of [
            "all",
            "flagged",
            "uncertain",
            "submitted",
            "waiting",
            "active",
          ] as const) {
            const expected = learners.filter((_, i) => {
              const group = i % 5;
              return {
                all: true,
                flagged: group === 0,
                uncertain: group === 1,
                submitted: group === 3,
                waiting: group === 4,
                active: group < 3,
              }[filter];
            });
            for (const offset of [
              0,
              20,
              Math.floor(expected.length / 40) * 20,
              expected.length - 20,
            ]) {
              const after = expected[offset - 1];
              const start = performance.now();
              const result = await monitor(tx, actor, assignmentId, {
                filter,
                ...(after ? { after } : {}),
              });
              times.push(performance.now() - start);
              expect(result.counts).toEqual({
                all: 1000,
                active: 600,
                waiting: 200,
                submitted: 200,
                flagged: 200,
                uncertain: 200,
              });
              expect(result.items.map((item) => item.id)).toEqual(
                expected.slice(offset, offset + 20),
              );
              expect(result.next).toBe(
                offset + 20 === expected.length ? null : expected[offset + 19],
              );
            }
          }
          times.sort((a, b) => a - b);
          console.log(
            "Monitoring service ms",
            JSON.stringify({
              reads: times.length,
              p50: times[Math.ceil(times.length * 0.5) - 1],
              p95: times[Math.ceil(times.length * 0.95) - 1],
              max: times.at(-1),
            }),
          );
          // A reviewed snapshot can require follow-up. A later attempt must
          // not inherit the earlier attempt's flag.
          const prior = await tx.examAttempt.findFirstOrThrow({
            where: { assignmentId, outcome: "manual" },
            orderBy: { membershipId: "asc" },
            select: {
              id: true,
              organizationId: true,
              membershipId: true,
              deadline: true,
            },
          });
          const snapshot = await tx.browserSignal.findFirstOrThrow({
            where: { attemptId: prior.id, kind: "snapshot" },
            select: { id: true },
          });
          await tx.signalReview.create({
            data: {
              organizationId: prior.organizationId,
              signalId: snapshot.id,
              reviewerId: actor.user.id,
              decision: "followUp",
              note: "Fixture",
              revision: 1,
            },
          });
          const flagged = () =>
            monitor(tx, actor, assignmentId, { filter: "flagged" });
          expect((await flagged()).counts.flagged).toBe(201);
          // Multiple open signals on one attempt still represent one learner.
          await tx.browserSignal.create({
            data: {
              organizationId: prior.organizationId,
              attemptId: prior.id,
              kind: "hidden",
            },
          });
          expect((await flagged()).counts).toMatchObject({
            all: 1000,
            flagged: 201,
          });
          await tx.examAttempt.create({
            data: {
              organizationId: prior.organizationId,
              membershipId: prior.membershipId,
              assignmentId,
              number: 2,
              startedAt: new Date(),
              deadline: prior.deadline,
              durationEnd: prior.deadline,
              sessionId: randomUUID(),
              clientId: randomUUID(),
              sequence: [randomUUID()],
              evidenceEnabled: true,
            },
          });
          expect((await flagged()).counts.flagged).toBe(200);
          throw rollback;
        },
        { timeout: 30000 },
      )
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
  } finally {
    await deps.close();
  }
}, 35000);
