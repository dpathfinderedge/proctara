import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import type { Actor } from "../src/identity/tenancy.js";
import { billing } from "../src/billing/overview.js";

export async function checkBilling(
  db: PrismaClient,
  admin: Actor,
  outsider: Actor,
  instructor: Actor,
  learner: Actor,
) {
  const id = admin.activeOrganizationId;
  if (!id) throw Error("Expected test organization");
  const where = { id };
  const local = { APP_ENV: "test", MAIL_MODE: "mailpit" } as const;
  for (const actor of [
    learner,
    instructor,
    { ...outsider, activeOrganizationId: id },
  ])
    await expect(billing(db, actor, local)).rejects.toMatchObject({
      status: 403,
    });
  const free = await billing(db, admin, local);
  expect(free.current).toMatchObject({
    tier: "free",
    state: "free",
    price: null,
    periodEnd: null,
  });
  expect(free.usage).toEqual({
    members: 3,
    concurrentAttempts: 0,
    cohorts: 1,
    questions: 0,
    assessments: 0,
    storage: "0",
  });
  expect(free.history.map((item) => item.state)).toEqual([
    "free",
    "manual",
    "free",
  ]);
  expect(free.catalog.map((p) => p.tier)).toEqual([
    "free",
    "starter",
    "professional",
    "enterprise",
  ]);
  expect(free.catalog[1]).toMatchObject({
    proposed: true,
    limits: null,
    prices: [],
  });
  for (const environment of ["production", "staging"] as const) {
    const published = await billing(db, admin, {
      APP_ENV: environment,
      MAIL_MODE: "resend",
    });
    expect(published.enterpriseContact).toBeNull();
    expect(published.catalog.map((p) => p.tier)).toEqual(["free"]);
  }
  expect(JSON.stringify(free)).not.toContain(id);
  await expect(
    db.organization.update({ where, data: { planId: "proposal-starter" } }),
  ).rejects.toThrow(/Proposed plans/);
  const original = await db.subscriptionChange.findFirstOrThrow({
    where: { organizationId: id },
  });
  await expect(
    db.subscriptionChange.delete({ where: { id: original.id } }),
  ).rejects.toThrow(/append only/);

  const plan = await db.plan.create({ data: { id: randomUUID() } });
  const revision = {
    cadence: "monthly",
    currency: "USD",
    minorDigits: 2,
    amountMinor: 1250n,
    effectiveAt: new Date(0),
  } as const;
  const first = await db.planPrice.create({
    data: { planId: plan.id, ...revision },
  });
  await expect(
    db.planPrice.update({
      where: { id: first.id },
      data: { amountMinor: 999n },
    }),
  ).rejects.toThrow(/append only/);
  const periodEnd = new Date(Date.now() + 86400000);
  const contract = {
    subscriptionState: "active" as const,
    priceId: first.id,
    periodEnd,
  };
  const wrong = await db.plan.create({ data: { id: randomUUID() } });
  await expect(
    db.organization.update({ where, data: { planId: wrong.id, ...contract } }),
  ).rejects.toMatchObject({ code: "P2003" });

  // The shared test catalog is never published outside this transaction.
  const rollback = Error("Roll back synthetic plan revisions");
  await expect(
    db.$transaction(async (tx) => {
      await tx.organization.update({ where, data: { requireAdminMfa: true } });
      await expect(billing(tx, admin, local)).rejects.toMatchObject({
        code: "SECOND_FACTOR_REQUIRED",
      });
      await tx.organization.update({ where, data: { requireAdminMfa: false } });
      // Checkout history references both the plan ID and tier. Keep that
      // identity stable even when the checkout tests have already run.
      const starter = await tx.plan.update({
        where: { tier: "starter" },
        data: {
          proposed: false,
          memberLimit: 2,
          bankLimit: 0,
          storageLimitBytes: 9007199254740993n,
        },
      });
      const starterPrice = await tx.planPrice.create({
        data: { planId: starter.id, ...revision },
      });
      const assign = () =>
        tx.organization.update({
          where,
          data: { ...contract, planId: starter.id, priceId: starterPrice.id },
        });
      await assign();
      await assign();
      for (const [cadence, amountMinor, effectiveAt] of [
        ["monthly", 2500n, new Date(1)],
        ["annual", 25000n, new Date(1)],
        ["monthly", 3500n, periodEnd],
      ] as const) {
        await tx.planPrice.create({
          data: {
            planId: starter.id,
            currency: "USD",
            minorDigits: 2,
            cadence,
            amountMinor,
            effectiveAt,
          },
        });
      }
      const active = await billing(tx, admin, {
        APP_ENV: "production",
        MAIL_MODE: "resend",
      });
      expect(active.current).toMatchObject({
        state: "active",
        price: { amountMinor: "1250" },
        limits: { members: 2, questions: 0, storage: "9007199254740993" },
      });
      expect(
        active.catalog
          .find((p) => p.tier === "starter")
          ?.prices.map((p) => p.amountMinor)
          .sort(),
      ).toEqual(["2500", "25000"]);
      expect(active.history.filter((c) => c.state === "active")).toHaveLength(
        1,
      );
      const adjacent = await billing(tx, outsider, local);
      expect(adjacent.history.some((c) => c.state === "active")).toBe(false);
      for (const subscriptionState of [
        "pastDue",
        "active",
        "cancelling",
      ] as const)
        await tx.organization.update({ where, data: { subscriptionState } });
      await tx.organization.update({
        where,
        data: {
          subscriptionState: "expired",
          periodEnd: null,
          priceId: null,
          planId: "free",
        },
      });
      const ended = await billing(tx, admin, local);
      expect(ended.current).toMatchObject({
        tier: "free",
        state: "expired",
        price: null,
      });
      expect(ended.history[1]).toMatchObject({
        state: "cancelling",
        tier: "starter",
        price: { amountMinor: "1250" },
      });
      throw rollback;
    }),
  ).rejects.toThrow(rollback.message);
  const restored = await billing(db, admin, local);
  expect(restored.history).toEqual(free.history);
  expect(restored.catalog).toEqual(free.catalog);
}
