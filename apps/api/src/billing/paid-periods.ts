import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Tx } from "../identity/tenancy.js";
import { graceDeadline } from "./renewal-period.js";

const source = z.object({
  domain: z.enum(["test", "live"]),
  organizationId: z.uuid(),
  changeId: z.bigint().positive(),
});
const payment = source
  .extend({
    kind: z.enum(["start", "renew", "replace"]),
    providerId: z.string().regex(/^[1-9][0-9]{0,24}$/),
    priceId: z.uuid(),
    amountMinor: z.bigint().positive(),
    currency: z.literal("NGN"),
    cadence: z.enum(["monthly", "annual"]),
    periodStart: z.date(),
    periodEnd: z.date(),
    paidAt: z.date(),
  })
  .strict();
const signal = source.extend({ kind: z.enum(["stopped", "failed"]) }).strict();

type Change =
  "started" | "renewed" | "replaced" | "cancelling" | "pastDue" | "expired";

// The organization row is locked until the history trigger, audit and any
// notification have committed. Never accept the history id from a browser.
export async function recordTransition(
  tx: Tx,
  organizationId: string,
  action: Change,
) {
  const change = await tx.subscriptionChange.findFirstOrThrow({
    where: { organizationId },
    orderBy: { id: "desc" },
    select: { id: true, state: true },
  });
  const expected =
    action === "started" || action === "renewed" || action === "replaced"
      ? "active"
      : action;
  if (change.state !== expected) throw Error("Subscription history missing");
  await tx.auditEvent.create({
    data: {
      organizationId,
      action: "subscription." + action,
      targetId: String(change.id),
    },
  });
  if (action === "expired" || action === "pastDue")
    await tx.subscriptionDispatch.create({ data: { changeId: change.id } });
  return change.id;
}

async function history(
  tx: Tx,
  { organizationId, changeId }: z.infer<typeof source>,
) {
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR UPDATE`;
  // Expiry can win the race with a late failure, followed by grace and
  // its expiry. A newer payment or manual change supersedes this term.
  const [origin, ...later] = await tx.subscriptionChange.findMany({
    where: { organizationId, id: { gte: changeId } },
    orderBy: { id: "asc" },
    take: 5,
    select: {
      id: true,
      state: true,
      planId: true,
      priceId: true,
      periodEnd: true,
    },
  });
  if (
    !origin ||
    origin.id !== changeId ||
    later.length > 3 ||
    later.some(
      ({ state }) =>
        state !== "expired" && state !== "pastDue" && state !== "cancelling",
    )
  )
    return null;
  return {
    origin,
    later,
    stopped: later.some((c) => c.state === "cancelling"),
  };
}

// Internal settlement boundary for independently verified decisions. There
// is no HTTP command or sandbox checkout path into workspace entitlements.
export async function applyPaidPeriod(
  db: PrismaClient,
  decision: z.input<typeof payment>,
) {
  const input = payment.parse(decision);
  if (input.domain !== "live") return false;
  const {
    organizationId,
    providerId,
    priceId,
    periodStart,
    paidAt,
    periodEnd,
    kind,
  } = input;
  return db.$transaction(async (tx) => {
    const term = await history(tx, input);
    if (!term) return false;
    const { origin, later, stopped } = term;
    if (kind === "start") {
      if (
        later.length ||
        (origin.planId !== "free" && origin.state !== "trial")
      )
        return false;
    } else {
      if (
        origin.state !== "active" ||
        !origin.periodEnd ||
        periodStart < origin.periodEnd
      )
        return false;
      if (kind === "renew" && (stopped || origin.priceId !== priceId))
        return false;
      if (
        kind === "replace" &&
        (!stopped ||
          origin.priceId === priceId ||
          periodStart.getTime() !== origin.periodEnd.getTime())
      )
        return false;
    }
    const price = await tx.planPrice.findUnique({
      where: { id: priceId },
      include: { plan: true },
    });
    if (
      !price ||
      price.plan.proposed ||
      price.effectiveAt > periodStart ||
      price.currency !== input.currency ||
      price.minorDigits !== 2 ||
      price.cadence !== input.cadence ||
      price.amountMinor !== input.amountMinor
    )
      return false;
    // Concurrent deliveries to different workspaces must also serialize
    // before either transaction can assign the same provider payment.
    await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${providerId},4713))`;
    if (
      await tx.subscriptionPayment.findUnique({
        where: { providerId },
        select: { providerId: true },
      })
    )
      return false;
    const now = new Date();
    if (periodStart > paidAt || paidAt > now || periodEnd <= now) return false;
    const workspace = await tx.organization.update({
      where: { id: organizationId },
      select: { name: true },
      data: {
        planId: price.planId,
        priceId,
        subscriptionState: "active",
        periodEnd,
      },
    });
    const changeId = await recordTransition(
      tx,
      organizationId,
      kind === "start" ? "started" : kind === "renew" ? "renewed" : "replaced",
    );
    await tx.subscriptionPayment.create({
      data: {
        providerId,
        organizationId,
        changeId,
        periodStart,
        paidAt,
        workspaceName: workspace.name,
      },
    });
    return true;
  });
}

export async function applyRenewalStatus(
  db: PrismaClient,
  decision: z.input<typeof signal>,
) {
  const input = signal.parse(decision);
  if (input.domain !== "live") return false;
  const { organizationId, kind } = input;
  return db.$transaction(async (tx) => {
    const term = await history(tx, input);
    if (!term) return false;
    const { origin, later } = term;
    if (origin.state !== "active" || !origin.periodEnd || !origin.priceId)
      return false;
    const now = new Date();
    const failed = kind === "failed";
    const periodEnd = failed
      ? graceDeadline(origin.periodEnd)
      : origin.periodEnd;
    if (periodEnd <= now) return false;
    if (failed) {
      if (now < origin.periodEnd || later.some((c) => c.state !== "expired"))
        return false;
    } else if (later.length) return false;
    const subscriptionState = failed ? "pastDue" : "cancelling";
    await tx.organization.update({
      where: { id: organizationId },
      data: {
        planId: origin.planId,
        priceId: origin.priceId,
        subscriptionState,
        periodEnd,
      },
    });
    await recordTransition(tx, organizationId, subscriptionState);
    return true;
  });
}
