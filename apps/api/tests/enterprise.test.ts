import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { enterpriseTerms } from "../src/billing/enterprise.js";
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
    await expect(call()).rejects.toMatchObject(denied);
    await db.platformPrivilege.create({ data: { userId: id } });
    actor = await principal(db, id);
    await expect(call()).rejects.toMatchObject({
      code: "SECOND_FACTOR_REQUIRED",
    });
    await db.user.update({ where, data: { twoFactorEnabled: true } });
    await db.session.update({ where, data: { secondFactorVerified: true } });
    actor = await principal(db, id);
    expect((await call()).destination).toBeNull();
    await db.plan.update({ where: tier, data: { proposed: false } });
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
    const current = { ...free, confirm: true };
    await db.organization.update({
      where: { id: org },
      data: {
        planId: plan.id,
        subscriptionState: "trial",
        periodEnd: new Date(Date.now() + 3600000),
      },
    });
    expect((await call()).destination).toBeNull();
    await expect(call(current)).rejects.toMatchObject(stale);
    await db.platformPrivilege.delete({ where: { userId: id } });
    await expect(call(current)).rejects.toMatchObject(denied);
  } finally {
    await db.organization.updateMany({
      where: { createdBy: id },
      data: { planId: "free", subscriptionState: null, periodEnd: null },
    });
    await db.plan.update({
      where: tier,
      data: { proposed: plan.proposed, memberLimit: plan.memberLimit },
    });
    await deps.close();
  }
}, 60000);
