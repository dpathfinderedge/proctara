import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  enterpriseDecision,
  enterpriseLimitDecision,
  enterpriseReview,
} from "@proctara/contracts";
import { z } from "zod";
import { denied, IdentityError } from "../identity/errors.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { verifyOperator } from "../identity/platform.js";
import { planView } from "./overview.js";
import type { Organization, Plan } from "../generated/prisma/client.js";

async function review(tx: Tx, organizationId: string) {
  const org = await tx.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      name: true,
      plan: true,
      subscriptionState: true,
      subscriptionChanges: {
        orderBy: { id: "desc" },
        take: 1,
        select: { id: true },
      },
    },
  });
  if (!org) throw denied();
  return enterpriseOptions(tx, org);
}

// Use the same eligibility and plan snapshot for display and locked confirmation.
export async function enterpriseOptions(
  tx: Tx,
  org: Pick<Organization, "id" | "name" | "subscriptionState"> & {
    plan: Plan;
    subscriptionChanges: { id: bigint }[];
  },
) {
  const organizationId = org.id;
  const free =
    org.plan.id === "free" &&
    (org.subscriptionState === null || org.subscriptionState === "expired");
  const manual =
    (org.plan.tier === "enterprise" ||
      org.plan.enterpriseOwnerId === organizationId) &&
    org.subscriptionState === null;
  const plan =
    free || manual
      ? await tx.plan.findUnique({
          where: free ? { tier: "enterprise" } : { id: "free" },
        })
      : null;
  const target = plan && !plan.proposed ? plan : null;
  const snapshot = enterpriseReview.parse({
    organizationId,
    name: org.name,
    revision: org.subscriptionChanges[0]?.id.toString(),
    current: planView(org.plan),
    destination: target && planView(target),
  });
  return { snapshot, target, current: org.plan };
}

export async function enterpriseTerms(
  tx: Tx,
  actor: Actor,
  id: unknown,
  command?: { body: unknown; limits?: true },
) {
  await verifyOperator(tx, actor);
  const organizationId = z.uuid().parse(id);
  const decision = command?.limits
    ? enterpriseLimitDecision.parse(command.body)
    : command
      ? enterpriseDecision.parse(command.body)
      : null;
  // Serialize the reviewed transition with workspace and catalog edits.
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "Plan" WHERE tier='enterprise' OR id='free' ORDER BY id FOR SHARE`;
  const { snapshot, target, current } = await review(tx, organizationId);
  if (!decision) {
    await audit(
      tx,
      actor.user.id,
      organizationId,
      "enterprise.reviewed",
      snapshot.revision,
    );
    return snapshot;
  }
  // Compare all reviewed permissions and limits, including a changed catalog at the same revision.
  const custom = "review" in decision ? decision : null;
  if (
    !target ||
    !(custom
      ? isDeepStrictEqual(custom.review, snapshot)
      : isDeepStrictEqual(decision, { ...snapshot, confirm: true }))
  )
    throw new IdentityError(
      409,
      "ENTERPRISE_TERMS_CHANGED",
      "Review the current workspace and plan before confirming.",
    );
  let planId = target.id;
  if (custom) {
    // On Free the destination is Enterprise. For an amendment it is Free,
    // so preserve the current agreement's features instead.
    const source = target.id === "free" ? current : target;
    const limits = custom.limits;
    if (
      target.id === "free" &&
      isDeepStrictEqual(limits, snapshot.current.limits)
    )
      throw new IdentityError(
        409,
        "ENTERPRISE_LIMITS_UNCHANGED",
        "These limits already apply.",
      );
    planId = randomUUID();
    await tx.plan.create({
      data: {
        id: planId,
        enterpriseOwnerId: organizationId,
        capabilities: source.capabilities,
        bankImports: source.bankImports,
        memberLimit: limits.members,
        concurrentAttemptLimit: limits.concurrentAttempts,
        assessmentLimit: limits.assessments,
        bankLimit: limits.questions,
        cohortLimit: limits.cohorts,
        storageLimitBytes:
          limits.storage === null ? null : BigInt(limits.storage),
      },
    });
  }
  await tx.organization.update({
    where: { id: organizationId },
    data: {
      planId,
      subscriptionState: null,
      priceId: null,
      periodEnd: null,
    },
  });
  const result = (await review(tx, organizationId)).snapshot;
  if (result.revision === snapshot.revision)
    throw Error("Missing Enterprise history");
  await audit(
    tx,
    actor.user.id,
    organizationId,
    custom
      ? "enterprise.limitsAssigned"
      : target.id === "free"
        ? "enterprise.ended"
        : "enterprise.provisioned",
    result.revision,
  );
  return result;
}
