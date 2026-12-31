import { accessDecision, accessRecord } from "@proctara/contracts";
import { z } from "zod";
import { activeAttempts } from "./entitlements.js";
import { denied, IdentityError } from "./errors.js";
import { verifyOperator } from "./platform.js";
import { audit, type Actor, type Tx } from "./tenancy.js";

export async function changeOrganizationAccess(
  tx: Tx,
  actor: Actor,
  target: unknown,
  body: unknown,
) {
  await verifyOperator(tx, actor);
  const organizationId = z.uuid().parse(target);
  const decision = accessDecision.parse(body);
  if (decision.organizationId !== organizationId) throw denied();

  // New attempts take a shared lock here. Count after any in-flight admission commits.
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR UPDATE`;
  const org = await tx.organization.findUnique({
    where: { id: organizationId },
    select: { access: true, accessRevision: true },
  });
  if (!org) throw denied();
  const members = await tx.membership.count({
    where: { organizationId, active: true },
  });
  const attempts = await activeAttempts(tx, organizationId, new Date());
  const { access, reason } = decision;
  if (
    org.accessRevision !== decision.revision ||
    (org.access === "active") === (access === "active") ||
    members !== decision.members ||
    attempts !== decision.attempts
  )
    throw new IdentityError(
      409,
      "ORGANIZATION_ACCESS_CHANGED",
      "Access or impact changed. Refresh the organization and review it again.",
    );
  if (access === "suspended" && attempts)
    throw new IdentityError(
      409,
      "EXAMS_IN_PROGRESS",
      "Wait for all live exams to finish before suspending this organization.",
    );
  const revision = org.accessRevision + 1;
  await tx.organization.update({
    where: { id: organizationId },
    data: { access, accessRevision: revision },
  });
  const change = await tx.organizationAccessChange.create({
    data: {
      organizationId,
      revision,
      actorId: actor.user.id,
      access,
      reason,
      members,
      attempts,
    },
  });
  const action =
    access === "active"
      ? "reactivated"
      : access === "emergency"
        ? "emergencySuspended"
        : "suspended";
  await audit(
    tx,
    actor.user.id,
    null,
    "platform.organization." + action,
    organizationId,
  );
  return accessRecord.parse({
    revision,
    access,
    reason,
    members,
    attempts,
    createdAt: change.createdAt.toISOString(),
  });
}
