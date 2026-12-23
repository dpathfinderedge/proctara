import { planCapability } from "@proctara/contracts";
import { IdentityError } from "./errors.js";
import type { Tx } from "./tenancy.js";
import type { Plan } from "../generated/prisma/client.js";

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
