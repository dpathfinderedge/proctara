import { randomInt, randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { browserControls } from "@proctara/contracts";
import { services } from "../src/services.js";
import { readEnvironment } from "../src/config.js";
import { billing } from "../src/billing/overview.js";
import {
  applyPaidPeriod,
  applyRenewalStatus,
} from "../src/billing/paid-periods.js";
import {
  expireSubscription,
  dispatchSubscription,
} from "../src/billing/subscriptions.js";
import { principal, readWorkspace } from "../src/identity/tenancy.js";
import { exam } from "../src/assignments/exam.js";
import { progressRoom } from "../src/assignments/live.js";

test("concurrent admissions, term expiry, renewals and durable admin notification", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services");
  const deps = services(env);
  const { db } = deps;
  try {
    const organizationId = randomUUID(),
      adminId = randomUUID(),
      teacher = randomUUID(),
      a = randomUUID(),
      b = randomUUID();
    const users = [adminId, teacher, a, b];
    const future = new Date(Date.now() + 3600000);
    const past = new Date(Date.now() - 60000);
    const where = { id: organizationId };
    await db.user.createMany({
      data: users.map((id) => ({
        id,
        name: "Subscription fixture",
        email: id + "@example.test",
        emailVerified: true,
      })),
    });
    const plan = await db.plan.create({
      data: {
        id: randomUUID(),
        capabilities: ["browserProctoring", "reportExports"],
        concurrentAttemptLimit: 1,
        storageLimitBytes: 12345n,
      },
    });
    const price = await db.planPrice.create({
      data: {
        planId: plan.id,
        cadence: "monthly",
        amountMinor: 10000n,
        minorDigits: 2,
        currency: "NGN",
        effectiveAt: past,
      },
    });
    await db.organization.create({
      data: {
        id: organizationId,
        name: "Term fixture",
        registrationKey: randomUUID(),
        createdBy: adminId,
        planId: plan.id,
        subscriptionState: "trial",
        periodEnd: new Date(Date.now() + 1200000),
      },
    });
    await db.membership.createMany({
      data: users.map((id) => ({
        id,
        userId: id,
        organizationId,
        role:
          id === teacher
            ? ("instructor" as const)
            : id === adminId
              ? ("admin" as const)
              : ("learner" as const),
      })),
    });
    await db.session.createMany({
      data: users.map((id) => ({
        id,
        userId: id,
        activeOrganizationId: organizationId,
        token: randomUUID(),
        expiresAt: future,
      })),
    });
    const settings = {
      title: "Private exam",
      instructions: "",
      durationMinutes: 30,
      passingPercent: null,
      shuffleQuestions: false,
      shuffleOptions: false,
    };
    const draft = await db.assessmentDraft.create({
      data: { organizationId, ownerId: teacher, ...settings },
    });
    const version = await db.assessmentVersion.create({
      data: {
        organizationId,
        draftId: draft.id,
        number: 1,
        revision: 1,
        settings,
        questions: [
          {
            type: "written",
            prompt: "Private prompt",
            marks: 1,
            required: false,
          },
        ],
        questionCount: 1,
        totalMarks: 1,
      },
    });
    const controls = browserControls.parse(["focus", "clipboard"]);
    const { id: assignmentId } = await db.assignment.create({
      data: {
        organizationId,
        versionId: version.id,
        startsAt: past,
        endsAt: future,
        attemptLimit: 2,
        instructions: "",
        navigation: "free",
        security: "browser",
        browserControls: controls,
        release: "manual",
        reviewHash: randomUUID(),
      },
    });
    await db.assignmentRecipient.createMany({
      data: [a, b].map((membershipId) => ({
        organizationId,
        membershipId,
        assignmentId,
      })),
    });
    const admin = await principal(db, adminId);
    const overview = () => billing(db, admin, env);
    const initial = await overview();
    expect(initial.current.limits?.concurrentAttempts).toBe(1);
    expect(initial.affectedAssignments).toEqual([
      {
        id: assignmentId,
        security: "browser",
        startsAt: past.toISOString(),
        endsAt: future.toISOString(),
      },
    ]);
    expect(JSON.stringify(initial)).not.toContain("Private");
    const run = (
      userId: string,
      action: "start" | "resume" | "submit" = "start",
      revision = 0,
      number = 1,
    ) =>
      db.$transaction(async (tx) =>
        exam(tx, await principal(tx, userId), assignmentId, {
          expectedUserId: userId,
          clientId: userId,
          number,
          action,
          revision,
          confirmedControls: controls,
        }),
      );
    const starts = await Promise.allSettled([run(a), run(b)]);
    expect(starts.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(starts).toContainEqual(
      expect.objectContaining({
        status: "rejected",
        reason: expect.objectContaining({ code: "ATTEMPT_CAPACITY" }),
      }),
    );
    const admitted = starts[0]?.status === "fulfilled" ? a : b;
    const waiting = admitted === a ? b : a;
    await expect(run(admitted)).resolves.toMatchObject({ state: "active" });
    expect((await overview()).usage.concurrentAttempts).toBe(1);
    const watch = () =>
      progressRoom(db, teacher, {
        userId: teacher,
        organizationId,
        assignmentId,
      });
    await expect(watch()).resolves.toMatchObject({ membershipId: teacher });

    // The worker has not run. Every new access decision must already see Free.
    await db.organization.update({ where, data: { periodEnd: past } });
    expect((await overview()).current).toMatchObject({
      tier: "free",
      state: "expired",
      price: null,
    });
    await expect(watch()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(run(waiting)).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    expect(
      (await db.examAttempt.findFirstOrThrow({ where: { organizationId } }))
        .admissionStorageLimitBytes,
    ).toBe(12345n);
    const expire = () => expireSubscription(db, organizationId);
    expect((await Promise.all([expire(), expire()])).sort()).toEqual([
      false,
      true,
    ]);
    const record = await db.subscriptionChange.findFirstOrThrow({
      where: { organizationId, state: "expired" },
    });
    const notify = () => dispatchSubscription(db, env, record.id);
    await Promise.all([notify(), notify()]);
    expect(await db.notice.count({ where: { userId: { in: users } } })).toBe(1);
    expect(await db.notice.count({ where: { userId: adminId } })).toBe(1);
    expect(
      await db.auditEvent.count({
        where: { organizationId, action: "subscription.expired" },
      }),
    ).toBe(1);
    const resume = await run(admitted, "resume");
    if (resume.state !== "active") throw Error("Resume failed");
    await expect(
      run(admitted, "submit", resume.revision),
    ).resolves.toMatchObject({ state: "submitted" });
    expect((await overview()).usage.concurrentAttempts).toBe(0);

    const contract = { planId: plan.id, priceId: price.id };
    for (const subscriptionState of [
      "active",
      "pastDue",
      "cancelling",
    ] as const) {
      await db.organization.update({
        where,
        data: { ...contract, subscriptionState, periodEnd: future },
      });
      expect(
        (await readWorkspace(db, admin, organizationId)).organization.planId,
      ).toBe(plan.id);
      expect(await expire()).toBe(false);
      await db.organization.update({ where, data: { periodEnd: past } });
      expect((await overview()).current.state).toBe("expired");
    }
    await db.organization.update({
      where,
      data: { subscriptionState: "active", periodEnd: future },
    });
    expect(await expire()).toBe(false);
    await expect(run(waiting)).resolves.toMatchObject({ state: "active" });
    await db.organization.update({ where, data: { periodEnd: past } });
    const previous = await db.subscriptionChange.findFirstOrThrow({
      where: { organizationId },
      orderBy: { id: "desc" },
    });
    expect(await expire()).toBe(true);
    const stale = await db.subscriptionChange.findFirstOrThrow({
      where: { organizationId },
      orderBy: { id: "desc" },
    });
    // A verified failure and a late settlement both arrive while the
    // learner's previously admitted attempt is active.
    const source = {
      domain: "live",
      organizationId,
      changeId: previous.id,
    } as const;
    expect(await applyRenewalStatus(db, { ...source, kind: "failed" })).toBe(
      true,
    );
    expect((await overview()).current.state).toBe("pastDue");
    expect(
      await applyPaidPeriod(db, {
        ...source,
        kind: "renew",
        providerId: String(randomInt(10000000000, 90000000000)),
        priceId: price.id,
        amountMinor: price.amountMinor,
        currency: "NGN",
        cadence: price.cadence,
        periodStart: past,
        paidAt: new Date(),
        periodEnd: future,
      }),
    ).toBe(true);
    await dispatchSubscription(db, env, stale.id);
    expect(await db.notice.count({ where: { userId: adminId } })).toBe(1);
    expect((await overview()).current.price?.amountMinor).toBe("10000");

    // Lower the cap below current usage, then move this synthetic workspace
    // to permanent Free. A new monitored start must respect both changes.
    const active = await run(waiting);
    if (active.state !== "active") throw Error("Missing admitted attempt");
    await db.plan.update({
      where: { id: plan.id },
      data: { concurrentAttemptLimit: 0, storageLimitBytes: 0n },
    });
    await expect(run(admitted, "start", 0, 2)).rejects.toMatchObject({
      code: "ATTEMPT_CAPACITY",
    });
    const resumed = await run(waiting, "resume");
    expect(resumed).toMatchObject({
      state: "active",
      id: active.id,
      deadline: active.deadline,
    });
    if (resumed.state !== "active") throw Error("Resume failed");
    await db.organization.update({
      where,
      data: {
        planId: "free",
        subscriptionState: null,
        priceId: null,
        periodEnd: null,
      },
    });
    await expect(run(admitted, "start", 0, 2)).rejects.toMatchObject({
      code: "EXAM_CONFLICT",
    });
    const saved = await db.$transaction(async (tx) =>
      exam(tx, await principal(tx, waiting), assignmentId, {
        expectedUserId: waiting,
        clientId: waiting,
        number: 1,
        action: "save",
        revision: resumed.revision,
        answer: "Retained answer",
        position: 0,
      }),
    );
    expect(saved).toMatchObject({
      state: "active",
      id: active.id,
      deadline: active.deadline,
      answer: "Retained answer",
    });
    await expect(
      run(waiting, "submit", resumed.revision + 1),
    ).resolves.toMatchObject({
      state: "submitted",
      id: active.id,
    });
    expect(
      await db.examAttempt.findUniqueOrThrow({ where: { id: active.id } }),
    ).toMatchObject({
      admissionStorageLimitBytes: 12345n,
      answers: { "0": "Retained answer" },
    });
    expect((await overview()).usage.concurrentAttempts).toBe(0);
  } finally {
    await deps.close();
  }
}, 60000);
