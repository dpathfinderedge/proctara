import { billingOverview } from "@proctara/contracts";
import { contactOverview } from "./enterprise-inquiries.js";
import { trialOffer } from "./trials.js";
import type { SalesSettings } from "./sales-destination.js";
import { z } from "zod";
import type { Environment } from "../config.js";
import {
  Prisma,
  type Plan,
  type PlanPrice,
  type SubscriptionState,
} from "../generated/prisma/client.js";
import { denied } from "../identity/errors.js";
import {
  includedCapabilities,
  activeAttempts,
} from "../identity/entitlements.js";
import { readWorkspace, type Actor, type Tx } from "../identity/tenancy.js";

export function configuredTerms(plan: Plan) {
  return {
    capabilities: includedCapabilities(plan),
    bankImports: plan.bankImports,
    limits: {
      members: plan.memberLimit,
      concurrentAttempts: plan.concurrentAttemptLimit,
      assessments: plan.assessmentLimit,
      questions: plan.bankLimit,
      cohorts: plan.cohortLimit,
      storage: plan.storageLimitBytes?.toString() ?? null,
    },
  };
}
export function planView(plan: Plan) {
  const terms = configuredTerms(plan);
  return {
    tier: plan.tier ?? "custom",
    proposed: plan.proposed,
    ...terms,
    limits: plan.proposed ? null : terms.limits,
  };
}
type Price = Pick<
  PlanPrice,
  "amountMinor" | "minorDigits" | "currency" | "effectiveAt" | "cadence"
>;
export function priceView(p: Price) {
  return {
    amountMinor: p.amountMinor.toString(),
    minorDigits: p.minorDigits,
    currency: p.currency,
    cadence: p.cadence,
    effectiveAt: p.effectiveAt.toISOString(),
  };
}
export function subscriptionTerms(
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

export async function effectivePrices(tx: Tx, ids: string[], asOf: Date) {
  return ids.length
    ? priceRows.parse(
        await tx.$queryRaw`
 SELECT DISTINCT ON ("planId",cadence::text) "planId",cadence::text AS cadence,"amountMinor",currency,"minorDigits","effectiveAt"
 FROM "PlanPrice" WHERE "planId" IN (${Prisma.join(ids)}) AND "effectiveAt"<=${asOf}
 ORDER BY "planId",cadence::text,"effectiveAt" DESC`,
      )
    : [];
}

export async function catalog(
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
  const prices = await effectivePrices(
    tx,
    sellable.map((p) => p.id),
    asOf,
  );
  return plans.map((p) => ({
    ...planView(p),
    prices: prices.filter((row) => row.planId === p.id).map(priceView),
  }));
}

export async function billingUsage(tx: Tx, organizationId: string, asOf: Date) {
  const active = { organizationId, archivedAt: null };
  const [members, concurrentAttempts, assessments, questions, cohorts, assets] =
    await Promise.all([
      tx.membership.count({ where: { organizationId, active: true } }),
      activeAttempts(tx, organizationId, asOf),
      tx.assessmentDraft.count({ where: active }),
      tx.bankQuestion.count({ where: active }),
      tx.cohort.count({ where: active }),
      tx.privateAsset.aggregate({
        where: { organizationId, sourceId: null },
        _sum: { bytes: true },
      }),
    ]);
  return {
    members,
    concurrentAttempts,
    assessments,
    questions,
    cohorts,
    storage: String(assets._sum.bytes ?? 0),
  };
}

export async function billing(tx: Tx, actor: Actor, env: SalesSettings) {
  const organizationId = actor.activeOrganizationId;
  if (!organizationId) throw denied();
  const member = await readWorkspace(tx, actor, organizationId, true);
  if (member.removedAt) throw denied();
  const org = member.organization;
  const asOf = new Date();
  const [usage, plans, changes, price] = await Promise.all([
    billingUsage(tx, organizationId, asOf),
    catalog(tx, env.APP_ENV, asOf),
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
  // Include only scheduling metadata. Billing access does not grant access
  // to the instructor's assessment content or the recipient roster.
  const free = plans.find((plan) => plan.tier === "free");
  const after = org.periodEnd ?? asOf;
  const unavailable = free?.capabilities.includes("browserProctoring")
    ? free.capabilities.includes("webcamProctoring")
      ? []
      : ["webcam"]
    : ["browser", "webcam"];
  const affected =
    unavailable.length && (org.periodEnd || org.subscriptionState === "expired")
      ? await tx.assignment.findMany({
          where: {
            organizationId,
            security: { in: unavailable },
            cancelledAt: null,
            closedAt: null,
            OR: [{ endsAt: { gt: after } }, { extendedUntil: { gt: after } }],
            recipients: { some: { removedAt: null } },
          },
          select: {
            id: true,
            startsAt: true,
            endsAt: true,
            extendedUntil: true,
            security: true,
          },
          orderBy: [{ startsAt: "asc" }, { id: "asc" }],
          take: 6,
        })
      : [];
  return billingOverview.parse({
    trialOffer:
      org.planId === "free" &&
      org.subscriptionState === null &&
      plans.some((p) => p.tier === "professional" && !p.proposed)
        ? await trialOffer(tx, organizationId)
        : null,
    enterpriseContact: plans.some((p) => p.tier === "enterprise")
      ? await contactOverview(tx, actor, env)
      : null,
    affectedAssignments: affected.slice(0, 5).map((row) => ({
      id: row.id,
      security: row.security,
      startsAt: row.startsAt.toISOString(),
      endsAt: (row.extendedUntil ?? row.endsAt).toISOString(),
    })),
    moreAffected: affected.length > 5,
    current: {
      ...planView(org.plan),
      ...subscriptionTerms(
        org.planId,
        org.subscriptionState,
        org.periodEnd,
        price,
      ),
    },
    usage,
    catalog: plans,
    asOf: asOf.toISOString(),
    history: changes.map((c) => ({
      ...subscriptionTerms(c.planId, c.state, c.periodEnd, c.price),
      tier: c.tier ?? "custom",
      recordedAt: c.recordedAt.toISOString(),
      baseline: c.baseline,
    })),
  });
}
