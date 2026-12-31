import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { enterpriseTerms } from "../src/billing/enterprise.js";
import { subscriptionHistory } from "../src/billing/platform-subscriptions.js";
import { billing } from "../src/billing/overview.js";
import { reserveSeat } from "../src/identity/entitlements.js";
import { operatorOverview } from "../src/identity/platform.js";
import { principal, provision } from "../src/identity/tenancy.js";

test("manual Enterprise changes require a current review and a verified operator", async () => {
  const env = readEnvironment();
  if (
    env.APP_ENV !== "test" ||
    !["localhost", "127.0.0.1"].includes(new URL(env.DATABASE_URL).hostname)
  )
    throw Error("Require isolated test database");
  const deps = services(env);
  const { db } = deps;
  const id = randomUUID();
  const where = { id };
  const tier = { tier: "enterprise" as const };
  const plan = await db.plan.findUniqueOrThrow({ where: tier });
  try {
    expect(plan.proposed).toBe(true);
    await db.user.create({
      data: {
        id,
        name: "Test operator",
        email: id + "@example.test",
        emailVerified: true,
      },
    });
    await db.session.create({
      data: {
        id,
        userId: id,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    await db.$transaction(async (tx) =>
      provision(
        tx,
        await principal(tx, id),
        "Enterprise fixture",
        randomUUID(),
      ),
    );
    let actor = await principal(db, id);
    const org = actor.activeOrganizationId;
    if (!org) throw Error("Missing workspace");
    const history = (query: unknown = {}, target = org) =>
      db.$transaction((tx) => subscriptionHistory(tx, actor, target, query), {
        isolationLevel: "RepeatableRead",
      });
    const call = (body?: unknown, target = org) =>
      db.$transaction((tx) =>
        enterpriseTerms(
          tx,
          actor,
          target,
          body === undefined ? undefined : { body },
        ),
      );
    const denied = { code: "ACCESS_DENIED" };
    const customize = (body: unknown) =>
      db.$transaction((tx) =>
        enterpriseTerms(tx, actor, org, { body, limits: true }),
      );
    await expect(customize({})).rejects.toMatchObject(denied);
    await expect(history()).rejects.toMatchObject(denied);
    await expect(call()).rejects.toMatchObject(denied);
    await db.platformPrivilege.create({ data: { userId: id } });
    actor = await principal(db, id);
    await expect(call()).rejects.toMatchObject({
      code: "SECOND_FACTOR_REQUIRED",
    });
    await expect(history()).rejects.toMatchObject({
      code: "SECOND_FACTOR_REQUIRED",
    });
    await db.user.update({ where, data: { twoFactorEnabled: true } });
    await db.twoFactor.create({
      data: {
        id: randomUUID(),
        userId: id,
        verified: true,
        secret: randomUUID(),
        backupCodes: randomUUID(),
      },
    });
    await db.session.update({ where, data: { secondFactorVerified: true } });
    actor = await principal(db, id);
    expect((await call()).destination).toBeNull();
    expect((await history()).review).toBeNull();
    for (const query of [
      { before: "0" },
      { before: "9223372036854775808" },
      { organizationId: org },
    ]) {
      await expect(history(query)).rejects.toMatchObject({ name: "ZodError" });
    }
    const totals = () => db.$transaction((tx) => operatorOverview(tx, actor));
    const baseline = await totals();
    await db.session.update({ where, data: { secondFactorVerified: false } });
    await expect(totals()).rejects.toMatchObject(denied);
    await expect(history()).rejects.toMatchObject(denied);
    await expect(call()).rejects.toMatchObject(denied);
    await db.session.update({ where, data: { secondFactorVerified: true } });
    await db.plan.update({ where: tier, data: { proposed: false } });
    expect((await history()).review).toEqual(await call());
    const first = { ...(await call()), confirm: true };
    await expect(call({ ...first, confirm: false })).rejects.toThrow();
    await expect(call(first, randomUUID())).rejects.toMatchObject(denied);
    const stale = { code: "ENTERPRISE_TERMS_CHANGED" };
    await expect(
      call({ ...first, organizationId: randomUUID() }),
    ).rejects.toMatchObject(stale);
    await db.plan.update({ where: tier, data: { memberLimit: 17 } });
    await expect(call(first)).rejects.toMatchObject(stale);
    const grant = { ...(await call()), confirm: true };
    const results = await Promise.allSettled([call(grant), call(grant)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")?.reason).toMatchObject(
      stale,
    );
    const active = await call();
    expect(await totals()).toMatchObject({
      free: baseline.free - 1,
      manual: baseline.manual + 1,
      payments: baseline.payments,
    });
    expect(active.current).toMatchObject({
      tier: "enterprise",
      limits: { members: 17 },
    });
    expect(
      await db.auditEvent.count({
        where: {
          organizationId: org,
          actorId: id,
          action: "enterprise.provisioned",
          targetId: active.revision,
        },
      }),
    ).toBe(1);
    const end = { ...active, confirm: true };
    const free = await call(end);
    expect(free.current.tier).toBe("free");
    expect(await totals()).toMatchObject({
      free: baseline.free,
      manual: baseline.manual,
    });
    await expect(call(grant)).rejects.toMatchObject(stale);
    expect(
      await db.auditEvent.count({
        where: {
          organizationId: org,
          actorId: id,
          action: "enterprise.ended",
          targetId: free.revision,
        },
      }),
    ).toBe(1);
    expect(
      await db.subscriptionPayment.count({ where: { organizationId: org } }),
    ).toBe(0);
    const limits = {
      members: 1,
      concurrentAttempts: 2,
      questions: 400,
      assessments: null,
      cohorts: 0,
      storage: "9007199254740993",
    };
    const custom = { review: free, confirm: true, limits };
    for (const invalid of [
      { members: 0 },
      { storage: "9223372036854775808" },
      { cohorts: -1 },
      { questions: 2147483648 },
      { capabilities: [] },
    ])
      await expect(
        customize({ ...custom, limits: { ...limits, ...invalid } }),
      ).rejects.toThrow();
    await expect(customize({ ...custom, review: first })).rejects.toThrow();
    const grants = await Promise.allSettled([
      customize(custom),
      customize(custom),
    ]);
    expect(grants.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(grants.find((r) => r.status === "rejected")?.reason).toMatchObject(
      stale,
    );
    const privateReview = await call();
    expect(privateReview.current).toMatchObject({
      tier: "custom",
      limits,
      capabilities: active.current.capabilities,
    });
    const overview = await billing(db, actor, env);
    expect(overview.current).toMatchObject({ state: "manual", limits });
    expect(overview.catalog.some((p) => p.tier === "custom")).toBe(false);
    await expect(
      reserveSeat(db, org, overview.current.limits?.members ?? null),
    ).rejects.toMatchObject({ code: "MEMBER_LIMIT" });
    const owner = { enterpriseOwnerId: org };
    expect(await db.plan.count({ where: owner })).toBe(1);
    const original = await db.plan.findFirstOrThrow({ where: owner });
    const other = await db.organization.create({
      data: {
        createdBy: id,
        name: "Separate workspace",
        registrationKey: randomUUID(),
      },
    });
    await expect(
      db.organization.update({
        where: { id: other.id },
        data: { planId: original.id },
      }),
    ).rejects.toThrow(/Private terms/);
    await expect(
      db.plan.update({ where: { id: original.id }, data: { memberLimit: 7 } }),
    ).rejects.toThrow(/append only/);
    await expect(
      customize({ ...custom, review: privateReview }),
    ).rejects.toMatchObject({ code: "ENTERPRISE_LIMITS_UNCHANGED" });
    const amended = await customize({
      ...custom,
      review: privateReview,
      limits: { ...limits, members: 23 },
    });
    expect(amended.current.limits?.members).toBe(23);
    const records = await history();
    expect(records.review).toEqual(amended);
    expect(records.history.slice(0, 2)).toMatchObject([
      {
        revision: amended.revision,
        privateTerms: { limits: { ...limits, members: 23 } },
      },
      { revision: privateReview.revision, privateTerms: { limits } },
    ]);
    expect(records.history[2]?.privateTerms).toBeNull();
    expect(JSON.stringify(records)).not.toMatch(
      /planId|enterpriseOwnerId|providerId|@example\.test/,
    );
    await expect(
      history({ before: amended.revision }, other.id),
    ).rejects.toMatchObject(denied);
    expect(
      (await history({}, other.id)).history.every(
        (change) => change.privateTerms === null,
      ),
    ).toBe(true);
    expect(
      await db.auditEvent.count({
        where: {
          action: "platform.subscription.viewed",
          actorId: id,
          targetId: org,
        },
      }),
    ).toBeGreaterThan(0);
    expect(amended.current.capabilities).toEqual(active.current.capabilities);
    await expect(
      call({ ...privateReview, confirm: true }),
    ).rejects.toMatchObject(stale);
    expect((await db.plan.findUniqueOrThrow({ where: tier })).memberLimit).toBe(
      17,
    );
    expect(
      (await db.plan.findUniqueOrThrow({ where: { id: original.id } }))
        .memberLimit,
    ).toBe(1);
    expect(
      await db.auditEvent.count({
        where: {
          organizationId: org,
          actorId: id,
          action: "enterprise.limitsAssigned",
          targetId: { in: [privateReview.revision, amended.revision] },
        },
      }),
    ).toBe(2);
    const restored = await call({ ...amended, confirm: true });
    expect(restored.current.tier).toBe("free");
    const current = { ...restored, confirm: true };
    await db.organization.update({
      where: { id: org },
      data: {
        planId: plan.id,
        subscriptionState: "trial",
        periodEnd: new Date(Date.now() + 3600000),
      },
    });
    expect((await call()).destination).toBeNull();
    await expect(
      customize({ ...custom, review: await call() }),
    ).rejects.toMatchObject(stale);
    await expect(call(current)).rejects.toMatchObject(stale);
    for (let days = 10; days > 0; days--) {
      await db.organization.update({
        where: { id: org },
        data: { periodEnd: new Date(Date.now() - days * 86400000) },
      });
    }
    const firstPage = await history();
    expect(firstPage.current).toMatchObject({
      tier: "free",
      state: "expired",
      price: null,
    });
    expect(firstPage.review).toBeNull();
    expect(firstPage.history[0]?.state).toBe("trial");
    expect(firstPage.history).toHaveLength(10);
    expect(firstPage.next).toBe(firstPage.history.at(-1)?.revision);
    const secondPage = await history({ before: firstPage.next });
    expect(secondPage.next).toBeNull();
    const revisions = [...firstPage.history, ...secondPage.history].map(
      (change) => BigInt(change.revision),
    );
    expect(
      revisions.every((n, i) => i === 0 || n < (revisions[i - 1] ?? 0n)),
    ).toBe(true);
    expect(revisions).toHaveLength(
      await db.subscriptionChange.count({ where: { organizationId: org } }),
    );
    // A later price revision must not reprice the earlier subscription.
    const paid = await db.plan.create({ data: { id: randomUUID() } });
    for (const [amountMinor, age] of [
      [10000n, 2],
      [12500n, 1],
    ] as const) {
      const price = await db.planPrice.create({
        data: {
          planId: paid.id,
          cadence: "monthly",
          currency: "NGN",
          minorDigits: 2,
          amountMinor,
          effectiveAt: new Date(Date.now() - age * 86400000),
        },
      });
      await db.organization.update({
        where: { id: other.id },
        data: {
          planId: paid.id,
          priceId: price.id,
          subscriptionState: "active",
          periodEnd: new Date(Date.now() + 3600000),
        },
      });
    }
    const commercial = await history({}, other.id);
    expect(commercial.current.price?.amountMinor).toBe("12500");
    expect(commercial.review).toBeNull();
    expect(
      commercial.history.slice(0, 2).map((change) => change.price?.amountMinor),
    ).toEqual(["12500", "10000"]);
    await db.platformPrivilege.delete({ where: { userId: id } });
    await expect(history()).rejects.toMatchObject(denied);
    await expect(call(current)).rejects.toMatchObject(denied);
  } finally {
    await db.organization.updateMany({
      where: { createdBy: id },
      data: {
        planId: "free",
        subscriptionState: null,
        periodEnd: null,
        priceId: null,
      },
    });
    await db.plan.update({
      where: tier,
      data: { proposed: plan.proposed, memberLimit: plan.memberLimit },
    });
    await deps.close();
  }
}, 60000);
