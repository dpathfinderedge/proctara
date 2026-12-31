import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { changePlan, readPlans } from "../src/billing/catalog.js";
import { billing } from "../src/billing/overview.js";
import { principal, provision, type Tx } from "../src/identity/tenancy.js";
import { catalogPricePageSize, type planReview } from "@proctara/contracts";
import type { z } from "zod";

function fixture() {
  const env = readEnvironment();
  if (
    env.APP_ENV !== "test" ||
    !["localhost", "127.0.0.1"].includes(new URL(env.DATABASE_URL).hostname)
  )
    throw Error("Require isolated test database");
  return { env, deps: services(env) };
}
async function operator(tx: Tx, id: string) {
  await tx.user.create({
    data: {
      id,
      name: "Operator",
      email: id + "@example.test",
      emailVerified: true,
      twoFactorEnabled: true,
    },
  });
  await tx.session.create({
    data: {
      id,
      userId: id,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  await tx.twoFactor.create({
    data: {
      id,
      userId: id,
      verified: true,
      secret: randomUUID(),
      backupCodes: randomUUID(),
    },
  });
}
function decision(review: z.infer<typeof planReview>) {
  return {
    review,
    terms: {
      ...review.terms,
      limits: {
        ...review.terms.limits,
        members: review.terms.limits.members === 27 ? 28 : 27,
        storage: "9007199254740993",
      },
    },
    reason: "Isolated plan review",
    price: null,
    confirm: true,
  };
}
const denied = { code: "ACCESS_DENIED" };
const stale = { code: "CATALOG_CHANGED" };

test("catalog edits validate scope, reviewed impact, prices and durable evidence", async () => {
  const { env, deps } = fixture();
  const id = randomUUID();
  const rollback = new Error("Roll back shared catalog fixtures");
  try {
    await expect(
      deps.db.$transaction(
        async (tx) => {
          await operator(tx, id);
          await tx.session.update({
            where: { id },
            data: { secondFactorVerified: true },
          });
          await provision(
            tx,
            await principal(tx, id),
            "Plan fixture",
            randomUUID(),
          );
          let actor = await principal(tx, id);
          const list = (input: unknown = {}) => readPlans(tx, actor, input);
          const update = (tier: string, input: unknown) =>
            changePlan(tx, actor, tier, input);
          await expect(list()).rejects.toMatchObject(denied);
          await expect(update("free", {})).rejects.toMatchObject(denied);
          await tx.platformPrivilege.create({ data: { userId: id } });
          await tx.session.update({
            where: { id },
            data: { secondFactorVerified: false },
          });
          actor = await principal(tx, id);
          await expect(list()).rejects.toMatchObject({
            code: "SECOND_FACTOR_REQUIRED",
          });
          await tx.session.update({
            where: { id },
            data: { secondFactorVerified: true },
          });
          actor = await principal(tx, id);
          await expect(list({ tier: "custom" })).rejects.toThrow();
          await expect(list({ page: "0" })).rejects.toThrow();
          const before = await list({ tier: "starter" });
          expect(before.plans.map((p) => p.tier)).toEqual([
            "free",
            "starter",
            "professional",
            "enterprise",
          ]);
          expect(JSON.stringify(before)).not.toMatch(
            /@example|actorId|planId|enterpriseOwnerId/,
          );
          const [free, starter, , enterprise] = before.plans;
          if (!free || !starter || !enterprise)
            throw Error("Missing shared plan");
          const price = { cadence: "monthly", amountMinor: "9007199254740993" };
          const edit = decision(starter);
          for (const bad of [
            { ...edit, confirm: false },
            { ...edit, reason: " " },
            { ...edit, reason: "🧪🧪🧪" },
            { ...edit, proposed: false },
            {
              ...edit,
              terms: { ...edit.terms, capabilities: ["webcamProctoring"] },
            },
            {
              ...edit,
              terms: {
                ...edit.terms,
                capabilities: ["reportExports", "reportExports"],
              },
            },
            {
              ...edit,
              terms: {
                ...edit.terms,
                limits: { ...edit.terms.limits, members: 0 },
              },
            },
            {
              ...edit,
              price: { ...price, amountMinor: "9223372036854775808" },
            },
          ])
            await expect(update("starter", bad)).rejects.toThrow();
          await expect(update("custom", edit)).rejects.toThrow();
          await expect(update("enterprise", edit)).rejects.toMatchObject(stale);
          for (const plan of [free, enterprise])
            await expect(
              update(plan.tier, { ...decision(plan), price }),
            ).rejects.toMatchObject(denied);
          await expect(
            update("starter", { ...edit, terms: starter.terms }),
          ).rejects.toMatchObject({ code: "CATALOG_UNCHANGED" });
          await expect(
            update("starter", {
              ...edit,
              review: { ...starter, workspaces: starter.workspaces + 1 },
            }),
          ).rejects.toMatchObject(stale);
          const revised = await update("starter", { ...edit, price });
          expect(revised).toMatchObject({
            proposed: true,
            terms: edit.terms,
            prices: expect.arrayContaining([
              expect.objectContaining({
                ...price,
                currency: "NGN",
                minorDigits: 2,
              }),
            ]),
          });
          await expect(update("starter", edit)).rejects.toMatchObject(stale);
          const history = await list({ tier: "starter" });
          expect(history.revisions[0]).toMatchObject({
            previous: starter.terms,
            revised: edit.terms,
            reason: edit.reason,
            price,
          });
          expect(history.prices[0]?.amountMinor).toBe(price.amountMinor);
          const reprice = { ...edit, review: revised, price };
          await expect(update("starter", reprice)).rejects.toMatchObject({
            code: "CATALOG_UNCHANGED",
          });
          const replacement = { ...price, amountMinor: "10025" };
          await update("starter", { ...reprice, price: replacement });
          const repriced = await list({ tier: "starter" });
          expect(repriced.prices.slice(0, 2)).toMatchObject([
            replacement,
            price,
          ]);
          expect(repriced.revisions[1]?.price).toMatchObject(price);
          expect(
            repriced.plans
              .find((p) => p.tier === "starter")
              ?.prices.find((p) => p.cadence === "monthly"),
          ).toMatchObject(replacement);
          expect(repriced.priceCount).toBe(before.priceCount + 2);
          const pastEnd = String(
            Math.ceil(repriced.priceCount / catalogPricePageSize) + 1,
          );
          expect(
            (await list({ tier: "starter", page: pastEnd })).prices,
          ).toEqual([]);
          expect(
            await tx.auditEvent.count({
              where: {
                action: "platform.plan.revised",
                targetId: revised.revision,
                actorId: id,
              },
            }),
          ).toBe(1);
          const active = {
            ...decision(free),
            terms: {
              ...decision(free).terms,
              capabilities: ["reportExports"],
              bankImports: true,
            },
          };
          const saved = await update("free", active);
          expect(saved.proposed).toBe(false);
          const customer = await billing(tx, actor, env);
          expect(customer.current).toMatchObject({
            state: "free",
            price: null,
            ...active.terms,
          });
          expect(
            customer.catalog.find((p) => p.tier === "starter"),
          ).toMatchObject({ proposed: true, limits: null, prices: [] });
          await tx.platformPrivilege.delete({ where: { userId: id } });
          await expect(list()).rejects.toMatchObject(denied);
          await expect(update("free", active)).rejects.toMatchObject(denied);
          throw rollback;
        },
        { timeout: 30000 },
      ),
    ).rejects.toBe(rollback);
    expect(
      await deps.db.catalogRevision.count({ where: { actorId: id } }),
    ).toBe(0);
    expect(await deps.db.auditEvent.count({ where: { actorId: id } })).toBe(0);
  } finally {
    await deps.close();
  }
}, 60000);

test("two simultaneous operators cannot apply the same catalog revision twice", async () => {
  const { deps } = fixture();
  const { db } = deps;
  const ids = [randomUUID(), randomUUID()];
  try {
    const operators = await Promise.all(
      ids.map((id) =>
        db.$transaction(async (tx) => {
          await operator(tx, id);
          await tx.platformPrivilege.create({ data: { userId: id } });
          await tx.session.update({
            where: { id },
            data: { secondFactorVerified: true },
          });
          return principal(tx, id);
        }),
      ),
    );
    const first = operators[0];
    if (!first) throw Error("Missing operator");
    const initial = await db.$transaction((tx) =>
      readPlans(tx, first, { tier: "enterprise" }),
    );
    const plan = initial.plans.find((p) => p.tier === "enterprise");
    if (!plan || !plan.proposed) throw Error("Require unpublished fixture");
    const edit = decision(plan);
    const results = await Promise.allSettled(
      operators.map((actor) =>
        db.$transaction((tx) => changePlan(tx, actor, "enterprise", edit)),
      ),
    );
    const winner = results.find((r) => r.status === "fulfilled");
    if (!winner) throw Error("No winning edit");
    await db.$transaction((tx) =>
      changePlan(tx, first, "enterprise", {
        ...edit,
        review: winner.value,
        terms: plan.terms,
        reason: "Restore test catalog",
      }),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")?.reason).toMatchObject(
      stale,
    );
    await expect(
      db.catalogRevision.update({
        where: { id: BigInt(winner.value.revision) },
        data: { reason: "Overwrite prior decision" },
      }),
    ).rejects.toThrow(/append only/);
  } finally {
    await db.platformPrivilege.deleteMany({ where: { userId: { in: ids } } });
    await deps.close();
  }
}, 60000);
