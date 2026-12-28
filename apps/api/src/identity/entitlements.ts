import { planCapability } from "@proctara/contracts";
import { IdentityError } from "./errors.js";
import type { Tx } from "./tenancy.js";
import type { Plan, Organization } from "../generated/prisma/client.js";

// Enforce the access deadline even while the reconciliation worker is offline.
// Manual plans and permanent Free have no period end.
type Assigned = Organization & { plan: Plan };
export const expiredTerms = {
  planId: "free",
  subscriptionState: "expired",
  priceId: null,
  periodEnd: null,
} as const;
export async function effectiveOrganization(
  tx: Tx,
  org: Assigned,
  at = new Date(),
): Promise<Assigned> {
  if (!org.periodEnd || org.periodEnd > at) return org;
  const plan = await tx.plan.findUniqueOrThrow({ where: { id: "free" } });
  return { ...org, ...expiredTerms, plan };
}

export function activeAttempts(tx: Tx, organizationId: string, at: Date) {
  return tx.examAttempt.count({
    where: { organizationId, finishedAt: null, deadline: { gt: at } },
  });
}

export async function admitAttempt(tx: Tx, organizationId: string) {
  const org = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    include: { plan: true },
  });
  // The organization share lock orders plan changes. Only capped starts
  // contend with each other. Recheck the term after any wait for a place.
  const now = new Date();
  const current = await effectiveOrganization(tx, org, now);
  if (current.plan.concurrentAttemptLimit === null)
    return { plan: current.plan, startedAt: now };
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${org.id}, 4711))`;
  const startedAt = new Date();
  const { plan } = await effectiveOrganization(tx, org, startedAt);
  const cap = plan.concurrentAttemptLimit;
  if (cap !== null && (await activeAttempts(tx, org.id, startedAt)) >= cap)
    throw new IdentityError(
      409,
      "ATTEMPT_CAPACITY",
      "All available exam places are in use. Try again shortly or contact your instructor.",
    );
  return { plan, startedAt };
}

// Plan null means unlimited. An attempt without a snapshot must instead
// fall back to today's quota, including during a rolling migration.
export const unlimitedExamStorage = -1n;

export function canMonitor(plan: Pick<Plan, "capabilities">) {
  return plan.capabilities.includes("browserProctoring");
}

export function includedCapabilities(plan: Pick<Plan, "capabilities">) {
  return planCapability.options.filter((capability) =>
    plan.capabilities.includes(capability),
  );
}

// Call while holding the organization lock so concurrent admissions share the same usage count.
export async function reserveSeat(
  tx: Tx,
  organizationId: string,
  limit: number | null,
) {
  if (
    limit !== null &&
    (await tx.membership.count({ where: { organizationId, active: true } })) >=
      limit
  )
    throw new IdentityError(
      409,
      "MEMBER_LIMIT",
      "The organization has reached its member limit.",
    );
}
