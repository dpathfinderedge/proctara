import {
  platformSubscriptions,
  subscriptionHistoryQuery,
} from "@proctara/contracts";
import { z } from "zod";
import { effectiveOrganization } from "../identity/entitlements.js";
import { denied } from "../identity/errors.js";
import { verifyOperator } from "../identity/platform.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { enterpriseOptions } from "./enterprise.js";
import { billingUsage, planView, subscriptionTerms } from "./overview.js";

const pageSize = 10;

export async function subscriptionHistory(
  tx: Tx,
  actor: Actor,
  subject: unknown,
  query: unknown,
) {
  await verifyOperator(tx, actor);
  const id = z.uuid().parse(subject);
  const { before } = subscriptionHistoryQuery.parse(query);
  const row = await tx.organization.findUnique({
    where: { id },
    include: {
      plan: true,
      price: true,
      subscriptionChanges: {
        orderBy: { id: "desc" },
        take: 1,
        select: { id: true },
      },
    },
  });
  if (!row) throw denied();
  if (before) {
    const anchor = await tx.subscriptionChange.findUnique({
      where: { organizationId_id: { organizationId: id, id: BigInt(before) } },
      select: { id: true },
    });
    if (!anchor) throw denied();
  }
  const at = new Date();
  const [org, usage, options, changes] = await Promise.all([
    effectiveOrganization(tx, row, at),
    billingUsage(tx, id, at),
    enterpriseOptions(tx, row),
    tx.subscriptionChange.findMany({
      where: {
        organizationId: id,
        ...(before ? { id: { lt: BigInt(before) } } : {}),
      },
      orderBy: { id: "desc" },
      take: pageSize + 1,
      include: { price: true },
    }),
  ]);
  const page = changes.slice(0, pageSize);
  // Only private plans are immutable. Never attach today's shared catalog
  // limits to a historic revision, even if the plan ID still matches.
  const ids = page.filter((c) => c.tier === null).map((c) => c.planId);
  const privatePlans = ids.length
    ? await tx.plan.findMany({
        where: { enterpriseOwnerId: id, id: { in: ids } },
        take: pageSize,
      })
    : [];
  const agreements = new Map(privatePlans.map((p) => [p.id, planView(p)]));
  const result = platformSubscriptions.parse({
    id,
    name: row.name,
    access: row.access,
    asOf: at.toISOString(),
    usage,
    current: {
      ...planView(org.plan),
      ...subscriptionTerms(
        org.planId,
        org.subscriptionState,
        org.periodEnd,
        org.priceId ? row.price : null,
      ),
    },
    review: options.target ? options.snapshot : null,
    history: page.map((change) => ({
      revision: change.id.toString(),
      tier: change.tier ?? "custom",
      recordedAt: change.recordedAt.toISOString(),
      baseline: change.baseline,
      privateTerms: agreements.get(change.planId) ?? null,
      ...subscriptionTerms(
        change.planId,
        change.state,
        change.periodEnd,
        change.price,
      ),
    })),
    next: changes.length > pageSize ? page.at(-1)?.id.toString() : null,
  });
  await audit(tx, actor.user.id, null, "platform.subscription.viewed", id);
  return result;
}
