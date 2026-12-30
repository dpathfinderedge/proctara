import { isDeepStrictEqual } from "node:util";
import { enterpriseDecision, enterpriseReview } from "@proctara/contracts";
import { z } from "zod";
import { denied, IdentityError } from "../identity/errors.js";
import {
  audit,
  requirePlatform,
  type Actor,
  type Tx,
} from "../identity/tenancy.js";
import { planView } from "./overview.js";

async function review(tx: Tx, organizationId: string) {
  const org = await tx.organization.findUnique({
    where: { id: organizationId },
    select: {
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
  const free =
    org.plan.id === "free" &&
    (org.subscriptionState === null || org.subscriptionState === "expired");
  const manual =
    org.plan.tier === "enterprise" && org.subscriptionState === null;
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
  return { snapshot, target };
}

export async function enterpriseTerms(
  tx: Tx,
  actor: Actor,
  id: unknown,
  command?: { body: unknown },
) {
  requirePlatform(actor);
  const organizationId = z.uuid().parse(id);
  const decision = command ? enterpriseDecision.parse(command.body) : null;
  // The session lock does not cover privilege revocation or a concurrent plan change.
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR UPDATE`;
  const operator = await tx.$queryRaw<{ userId: string }[]>`
    SELECT p."userId" FROM "PlatformPrivilege" p JOIN "User" u ON u.id=p."userId"
    WHERE p."userId"=${actor.user.id} AND u."twoFactorEnabled" AND u."emailVerified" AND NOT u.disabled
    FOR SHARE OF p,u`;
  if (!operator.length) throw denied();
  await tx.$queryRaw`SELECT id FROM "Plan" WHERE tier='enterprise' OR id='free' ORDER BY id FOR SHARE`;
  const { snapshot, target } = await review(tx, organizationId);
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
  if (!target || !isDeepStrictEqual(decision, { ...snapshot, confirm: true }))
    throw new IdentityError(
      409,
      "ENTERPRISE_TERMS_CHANGED",
      "Review the current workspace and plan before confirming.",
    );
  await tx.organization.update({
    where: { id: organizationId },
    data: {
      planId: target.id,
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
    target.id === "free" ? "enterprise.ended" : "enterprise.provisioned",
    result.revision,
  );
  return result;
}
