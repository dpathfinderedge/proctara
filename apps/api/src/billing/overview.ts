import { billingOverview } from "@proctara/contracts";
import { z } from "zod";
import type { Environment } from "../config.js";
import {
  Prisma,
  type Plan,
  type PlanPrice,
  type SubscriptionState,
} from "../generated/prisma/client.js";
import { denied } from "../identity/errors.js";
import { includedCapabilities } from "../identity/entitlements.js";
import { readWorkspace, type Actor, type Tx } from "../identity/tenancy.js";

function planView(plan: Plan) {
  return {
    tier: plan.tier ?? "custom",
    proposed: plan.proposed,
    capabilities: includedCapabilities(plan),
    bankImports: plan.bankImports,
    limits: plan.proposed
      ? null
      : {
          members: plan.memberLimit,
          assessments: plan.assessmentLimit,
          questions: plan.bankLimit,
          cohorts: plan.cohortLimit,
          storage: plan.storageLimitBytes?.toString() ?? null,
        },
  };
}
type Price = Pick<
  PlanPrice,
  "amountMinor" | "minorDigits" | "currency" | "effectiveAt" | "cadence"
>;
function priceView(p: Price) {
  return {
    amountMinor: p.amountMinor.toString(),
    minorDigits: p.minorDigits,
    currency: p.currency,
    cadence: p.cadence,
    effectiveAt: p.effectiveAt.toISOString(),
  };
}
function terms(
  planId: string,
  state: SubscriptionState | null,
  periodEnd: Date | null,
  price: Price | null,
) {
  return {
    state: state ?? (planId === "free" ? "free" : "manual"),
    periodEnd: periodEnd?.toISOString() ?? null,
    price: price ? priceView(price) : null,
  };
}

const priceRows = z
  .array(
    z.object({
      planId: z.string(),
      cadence: z.enum(["monthly", "annual"]),
      amountMinor: z.bigint(),
      currency: z.string(),
      minorDigits: z.number(),
      effectiveAt: z.date(),
    }),
  )
  .max(8);

async function catalog(
  tx: Tx,
  environment: Environment["APP_ENV"],
  asOf: Date,
) {
  const preview = environment === "development" || environment === "test";
  const plans = await tx.plan.findMany({
    where: { tier: { not: null }, ...(!preview ? { proposed: false } : {}) },
    orderBy: { tier: "asc" },
    take: 4,
  });
  // Select only the current revision per cadence. Contracted prices are read by their immutable id.
  const sellable = plans.filter(
    (p) => !p.proposed && (p.tier === "starter" || p.tier === "professional"),
  );
  const prices = sellable.length
    ? priceRows.parse(
        await tx.$queryRaw`
 SELECT DISTINCT ON ("planId",cadence::text) "planId",cadence::text AS cadence,"amountMinor",currency,"minorDigits","effectiveAt"
 FROM "PlanPrice" WHERE "planId" IN (${Prisma.join(sellable.map((p) => p.id))}) AND "effectiveAt"<=${asOf}
 ORDER BY "planId",cadence::text,"effectiveAt" DESC`,
      )
    : [];
  return plans.map((p) => ({
    ...planView(p),
    prices: prices.filter((row) => row.planId === p.id).map(priceView),
  }));
}

export async function billing(
  tx: Tx,
  actor: Actor,
  environment: Environment["APP_ENV"],
) {
  const organizationId = actor.activeOrganizationId;
  if (!organizationId) throw denied();
  const member = await readWorkspace(tx, actor, organizationId, true);
  if (member.removedAt) throw denied();
  const org = member.organization;
  const asOf = new Date();
  const active = { organizationId, archivedAt: null };
  const [
    members,
    assessments,
    questions,
    cohorts,
    assets,
    plans,
    changes,
    price,
  ] = await Promise.all([
    tx.membership.count({ where: { organizationId, active: true } }),
    tx.assessmentDraft.count({ where: active }),
    tx.bankQuestion.count({ where: active }),
    tx.cohort.count({ where: active }),
    tx.privateAsset.aggregate({
      where: { organizationId, sourceId: null },
      _sum: { bytes: true },
    }),
    catalog(tx, environment, asOf),
    tx.subscriptionChange.findMany({
      where: { organizationId },
      orderBy: { id: "desc" },
      take: 10,
      include: { price: true },
    }),
    org.priceId
      ? tx.planPrice.findUniqueOrThrow({
          where: { planId_id: { planId: org.planId, id: org.priceId } },
        })
      : null,
  ]);
  return billingOverview.parse({
    current: {
      ...planView(org.plan),
      ...terms(org.planId, org.subscriptionState, org.periodEnd, price),
    },
    usage: {
      members,
      assessments,
      questions,
      cohorts,
      storage: String(assets._sum.bytes ?? 0),
    },
    catalog: plans,
    asOf: asOf.toISOString(),
    history: changes.map((c) => ({
      ...terms(c.planId, c.state, c.periodEnd, c.price),
      tier: c.tier ?? "custom",
      recordedAt: c.recordedAt.toISOString(),
      baseline: c.baseline,
    })),
  });
}
