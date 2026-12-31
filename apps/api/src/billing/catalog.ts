import { isDeepStrictEqual } from "node:util";
import {
  canProposePrice,
  catalogPricePageSize,
  catalogQuery,
  catalogTier,
  planCapability,
  planReview,
  platformPlans,
  revisePlan,
} from "@proctara/contracts";
import type { z } from "zod";
import { denied, IdentityError } from "../identity/errors.js";
import { platformTerms, verifyOperator } from "../identity/platform.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { configuredTerms, effectivePrices, priceView } from "./overview.js";

type Tier = z.infer<typeof catalogTier>;

async function snapshots(tx: Tx, at: Date, tier?: Tier) {
  const plans = await tx.plan.findMany({
    where: { tier: tier ?? { not: null }, enterpriseOwnerId: null },
    orderBy: { tier: "asc" },
    take: catalogTier.options.length,
    include: {
      revisions: { orderBy: { id: "desc" }, take: 1, select: { id: true } },
    },
  });
  const [prices, usage] = await Promise.all([
    effectivePrices(
      tx,
      plans.map((p) => p.id),
      at,
    ),
    tx.$queryRaw<
      { planId: string; workspaces: number; liveAttempts: number }[]
    >`
     WITH terms AS (${platformTerms(at)})
     SELECT t."effectivePlan" AS "planId",count(DISTINCT t.id)::float8 AS workspaces,
       count(e.id)::float8 AS "liveAttempts"
     FROM terms t JOIN "Plan" p ON p.id=t."effectivePlan" AND p.tier IS NOT NULL
     LEFT JOIN "ExamAttempt" e ON e."organizationId"=t.id AND e."finishedAt" IS NULL AND e.deadline>${at}
     GROUP BY t."effectivePlan"`,
  ]);
  return plans.map((plan) => {
    const counts = usage.find((u) => u.planId === plan.id);
    const review = planReview.parse({
      tier: plan.tier,
      proposed: plan.proposed,
      terms: configuredTerms(plan),
      revision: plan.revisions[0]?.id.toString() ?? "0",
      workspaces: counts?.workspaces ?? 0,
      liveAttempts: counts?.liveAttempts ?? 0,
      prices: prices.filter((p) => p.planId === plan.id).map(priceView),
    });
    return { planId: plan.id, review };
  });
}

export async function readPlans(tx: Tx, actor: Actor, input: unknown) {
  await verifyOperator(tx, actor);
  const { tier = "free", page = "1" } = catalogQuery.parse(input);
  const at = new Date();
  const rows = await snapshots(tx, at);
  const target = rows.find((row) => row.review.tier === tier);
  if (!target) throw denied();
  const where = { planId: target.planId };
  const [prices, priceCount, revisions] = await Promise.all([
    tx.planPrice.findMany({
      where,
      orderBy: [{ effectiveAt: "desc" }, { id: "desc" }],
      take: catalogPricePageSize,
      skip: (Number(page) - 1) * catalogPricePageSize,
    }),
    tx.planPrice.count({ where }),
    tx.catalogRevision.findMany({
      where,
      orderBy: { id: "desc" },
      take: 5,
      include: { price: true },
    }),
  ]);
  const result = platformPlans.parse({
    asOf: at.toISOString(),
    plans: rows.map((r) => r.review),
    prices: prices.map(priceView),
    priceCount,
    revisions: revisions.map((r) => ({
      revision: r.id.toString(),
      createdAt: r.createdAt.toISOString(),
      reason: r.reason,
      workspaces: r.workspaces,
      previous: r.previous,
      revised: r.revised,
      price: r.price && priceView(r.price),
    })),
  });
  await audit(tx, actor.user.id, null, "platform.plans.viewed", tier);
  return result;
}

export async function changePlan(
  tx: Tx,
  actor: Actor,
  subject: unknown,
  input: unknown,
) {
  await verifyOperator(tx, actor);
  const tier = catalogTier.parse(subject);
  const decision = revisePlan.parse(input);
  // The shared row serializes edits with other operators and Enterprise assignments.
  await tx.$queryRaw`SELECT id FROM "Plan" WHERE tier=${tier}::"CatalogTier" FOR UPDATE`;
  const at = new Date();
  const [row] = await snapshots(tx, at, tier);
  if (!row || !isDeepStrictEqual(row.review, decision.review)) {
    throw new IdentityError(
      409,
      "CATALOG_CHANGED",
      "The plan or its impact changed. Reload and review the current terms.",
    );
  }
  const { planId, review } = row;
  const { price, reason } = decision;
  const terms = {
    ...decision.terms,
    capabilities: planCapability.options.filter((c) =>
      decision.terms.capabilities.includes(c),
    ),
  };
  const changed = !isDeepStrictEqual(terms, review.terms);
  const current = review.prices.find((p) => p.cadence === price?.cadence);
  if (price && !canProposePrice(review)) throw denied();
  if (
    (!changed && !price) ||
    (price &&
      price.amountMinor === current?.amountMinor &&
      current.currency === "NGN" &&
      current.minorDigits === 2)
  ) {
    throw new IdentityError(
      409,
      "CATALOG_UNCHANGED",
      "These terms or the selected price already apply.",
    );
  }
  if (changed) {
    const limits = terms.limits;
    await tx.plan.update({
      where: { id: planId },
      data: {
        capabilities: terms.capabilities,
        bankImports: terms.bankImports,
        memberLimit: limits.members,
        assessmentLimit: limits.assessments,
        bankLimit: limits.questions,
        cohortLimit: limits.cohorts,
        concurrentAttemptLimit: limits.concurrentAttempts,
        storageLimitBytes:
          limits.storage === null ? null : BigInt(limits.storage),
      },
    });
  }
  // Only an unpublished self-service proposal can receive a new local price.
  // Existing contracts keep their immutable price ID. Nothing here publishes a tier.
  const created = price
    ? await tx.planPrice.create({
        data: {
          planId,
          cadence: price.cadence,
          amountMinor: BigInt(price.amountMinor),
          minorDigits: 2,
          currency: "NGN",
          effectiveAt: at,
        },
      })
    : null;
  const revision = await tx.catalogRevision.create({
    data: {
      planId,
      priceId: created?.id ?? null,
      actorId: actor.user.id,
      reason,
      workspaces: review.workspaces,
      previous: review.terms,
      revised: terms,
      createdAt: at,
    },
    select: { id: true },
  });
  await audit(
    tx,
    actor.user.id,
    null,
    "platform.plan.revised",
    revision.id.toString(),
  );
  return planReview.parse({
    ...review,
    terms,
    revision: revision.id.toString(),
    prices: created
      ? [
          ...review.prices.filter((p) => p.cadence !== created.cadence),
          priceView(created),
        ].sort((a, b) => a.cadence.localeCompare(b.cadence))
      : review.prices,
  });
}
