import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  checkoutList,
  checkoutRequest,
  checkoutStatus,
} from "@proctara/contracts";
import type { TestCheckout, TestRenewal } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { audit, workspace, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { checkoutUrl, testKey } from "./paystack.js";
import {
  blockingRenewal,
  hasOtherRenewal,
  stoppedSource,
  switchDate,
  renewalPeriod,
} from "./renewal-period.js";

function codeKey(env: Environment, reference: string) {
  return Buffer.from(
    hkdfSync(
      "sha256",
      env.AUTH_SECRET,
      reference,
      "proctara/paystack/test-access/v1",
      32,
    ),
  );
}

export function sealCode(env: Environment, reference: string, code: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", codeKey(env, reference), iv);
  const body = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

function unsealCode(env: Environment, reference: string, encoded: string) {
  const bytes = Buffer.from(encoded, "base64url");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    codeKey(env, reference),
    bytes.subarray(0, 12),
  );
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}

function status(
  row: TestCheckout & { renewal: TestRenewal | null },
  memberId: string,
) {
  const {
    id,
    reference,
    state,
    tier,
    cadence,
    amountMinor,
    currency,
    createdAt,
  } = row;
  return checkoutStatus.parse({
    ...(row.startsAt && { startsAt: row.startsAt.toISOString() }),
    id,
    reference,
    state,
    tier,
    cadence,
    amountMinor,
    currency,
    createdAt: createdAt.toISOString(),
    renewal: row.renewal
      ? {
          state: row.renewal.state,
          checkedAt: row.renewal.checkedAt?.toISOString() ?? null,
          nextPaymentAt: row.renewal.nextPaymentAt?.toISOString() ?? null,
          stopping: !!row.renewal.stopSessionId,
        }
      : null,
    canOpen:
      row.membershipId === memberId &&
      state === "pending" &&
      !!row.sealedCode &&
      row.expiresAt > new Date(),
    canCheck: row.replacesId
      ? !!row.renewal?.subscriptionCode || state === "review"
      : !!row.renewal?.subscriptionCode ||
        !["queued", "initializing", "reversed"].includes(state),
  });
}

async function admin(tx: Tx, actor: Actor) {
  const member = await workspace(tx, actor, actor.activeOrganizationId, true);
  if (member.removedAt) throw denied();
  return member;
}

const fixtureAmount = (env: Environment) =>
  env.PAYSTACK_TEST_AMOUNT_KOBO ?? 10000;

export async function listCheckouts(tx: Tx, actor: Actor, env: Environment) {
  const member = await admin(tx, actor);
  const now = new Date();
  const asOf = now.toISOString();
  if (!testKey(env))
    return {
      amountMinor: null,
      recurringEnabled: false,
      recurringBlocked: false,
      asOf,
      items: [],
    };
  const include = {
    renewal: {
      include: {
        invoices: {
          // Configured recurring tests have at most three invoice periods.
          orderBy: { periodStart: "desc" as const },
          take: 3,
          select: {
            state: true,
            periodStart: true,
            periodEnd: true,
            paidAt: true,
            providerId: true,
          },
        },
      },
    },
  };
  // Keep renewal controls available even after ten more one-time payments.
  const managed = await tx.testCheckout.findMany({
    where: {
      organizationId: member.organizationId,
      renewal: blockingRenewal(now),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include,
    take: 10,
  });
  const rows = await tx.testCheckout.findMany({
    where: {
      organizationId: member.organizationId,
      id: { notIn: managed.map((row) => row.id) },
    },
    include,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 10 - managed.length,
  });
  return checkoutList.parse({
    asOf,
    recurringBlocked: managed.length > 0,
    amountMinor: fixtureAmount(env),
    recurringEnabled: !!env.PAYSTACK_TEST_PLANS,
    items: [...managed, ...rows].map((row) => {
      const item = status(row, member.id);
      if (item.renewal && row.renewal) {
        const term = renewalPeriod(
          row.renewal.state,
          row.renewal.invoices,
          now,
          row.startsAt,
        );
        item.renewal.period =
          term &&
          (term.state === "expired"
            ? term
            : { state: term.state, periodEnd: term.periodEnd.toISOString() });
        if (managed.some((other) => other.id !== row.id)) item.canOpen = false;
        item.canReplace =
          !!env.PAYSTACK_TEST_PLANS &&
          managed.length === 1 &&
          managed[0]?.id === row.id &&
          !!switchDate(row, now);
      }
      return item;
    }),
  });
}

export async function requestCheckout(
  tx: Tx,
  actor: Actor,
  env: Environment,
  input: unknown,
) {
  const member = await admin(tx, actor);
  if (!testKey(env)) throw denied();
  const {
    tier,
    cadence,
    requestKey,
    expectedAmountMinor,
    recurring = false,
    replacement,
  } = checkoutRequest.parse(input);
  if (replacement && !recurring) throw denied();
  const { organizationId } = member;
  const existing = await tx.testCheckout.findUnique({
    include: { renewal: true },
    where: { organizationId_requestKey: { organizationId, requestKey } },
  });
  if (existing) {
    if (
      existing.membershipId !== member.id ||
      existing.replacesId !== (replacement?.checkoutId ?? null) ||
      existing.startsAt?.toISOString() !== replacement?.startsAt ||
      Boolean(existing.renewal) !== recurring ||
      existing.tier !== tier ||
      existing.cadence !== cadence ||
      existing.amountMinor !== expectedAmountMinor
    )
      throw new IdentityError(
        409,
        "CHECKOUT_CONFLICT",
        "Start a new test for a different selection.",
      );
    const previous = status(existing, member.id);
    if (
      previous.canOpen &&
      recurring &&
      (await hasOtherRenewal(tx, organizationId, existing.id))
    )
      previous.canOpen = false;
    return previous;
  }
  const code = recurring
    ? env.PAYSTACK_TEST_PLANS?.[`${tier}_${cadence}`]
    : undefined;
  const source = replacement
    ? await stoppedSource(
        tx,
        organizationId,
        replacement.checkoutId,
        new Date(replacement.startsAt),
      )
    : null;
  if (
    replacement &&
    (!source ||
      (source.tier === tier && source.cadence === cadence) ||
      source.renewal.planCode === code)
  )
    throw new IdentityError(
      409,
      "RENEWAL_CHANGED",
      "Choose a different plan or interval and check the paid period before scheduling.",
    );
  if (recurring) {
    if (!code) throw denied();
    if (!source && (await hasOtherRenewal(tx, organizationId)))
      throw new IdentityError(
        409,
        "RENEWAL_EXISTS",
        "Check the existing subscription and wait for its paid period to end before starting another recurring test.",
      );
  }
  const plan = await tx.plan.findUnique({ where: { tier } });
  if (!plan || expectedAmountMinor !== fixtureAmount(env))
    throw new IdentityError(
      409,
      "CHECKOUT_CHANGED",
      "Refresh to check the test amount and plan.",
    );
  const count = await tx.testCheckout.count({
    where: { organizationId, createdAt: { gt: new Date(Date.now() - 900000) } },
  });
  if (count >= 10)
    throw new IdentityError(
      429,
      "CHECKOUT_LIMIT",
      "Try again in 15 minutes.",
      900,
    );
  const row = await tx.testCheckout.create({
    include: { renewal: true },
    data: {
      ...(source && replacement
        ? {
            replacesId: source.id,
            startsAt: new Date(replacement.startsAt),
            customerReference: source.customerReference ?? source.reference,
          }
        : {}),
      ...(code ? { renewal: { create: { planCode: code } } } : {}),
      reference: "pt-test-" + randomUUID(),
      organizationId,
      membershipId: member.id,
      sessionId: actor.id,
      planId: plan.id,
      tier,
      cadence,
      requestKey,
      amountMinor: expectedAmountMinor,
      expiresAt: new Date(Date.now() + 1800000),
    },
  });
  await audit(
    tx,
    actor.user.id,
    organizationId,
    source ? "renewal.changeRequested" : "checkout.requested",
    row.id,
  );
  return status(row, member.id);
}

export async function checkoutAction(
  tx: Tx,
  actor: Actor,
  env: Environment,
  id: string,
  action: "open" | "verify" | "stop",
) {
  const member = await admin(tx, actor);
  if (!testKey(env)) throw denied();
  const { organizationId } = member;
  const row = await tx.testCheckout.findFirst({
    include: { renewal: true },
    where: { id, organizationId },
  });
  if (!row) throw denied();
  const summary = status(row, member.id);
  if (action === "open") {
    if (!summary.canOpen || !row.sealedCode) throw denied();
    if (row.renewal && (await hasOtherRenewal(tx, organizationId, row.id)))
      throw new IdentityError(
        409,
        "RENEWAL_EXISTS",
        "Another recurring test is still open or paid through a future date.",
      );
    const link = checkoutUrl(unsealCode(env, row.reference, row.sealedCode));
    await audit(tx, actor.user.id, organizationId, "checkout.opened", id);
    return link;
  }
  const { renewal } = row;
  if (action === "stop") {
    if (!renewal?.subscriptionCode) throw denied();
    if (
      renewal.stopSessionId ||
      ["cancelled", "nonRenewing", "completed"].includes(renewal.state)
    )
      return summary;
    if (!["active", "attention"].includes(renewal.state)) throw denied();
    const changed = await tx.testRenewal.updateMany({
      where: { checkoutId: id, organizationId, version: renewal.version },
      data: {
        stopSessionId: actor.id,
        stopSentAt: null,
        dueAt: new Date(),
        version: { increment: 1 },
      },
    });
    if (!changed.count)
      throw new IdentityError(
        409,
        "RENEWAL_CHANGED",
        "Refresh to check the renewal status.",
      );
    await audit(tx, actor.user.id, organizationId, "renewal.stopRequested", id);
    return status(
      { ...row, renewal: { ...renewal, stopSessionId: actor.id } },
      member.id,
    );
  }
  if (!summary.canCheck) throw denied();
  if (renewal?.customerId) {
    const dueAt = new Date(
      Math.max(Date.now(), (renewal.checkedAt?.getTime() ?? 0) + 15000),
    );
    await tx.testRenewal.updateMany({
      where: {
        checkoutId: id,
        organizationId,
        version: renewal.version,
        // A completed subscription can still have a late invoice.
        OR: [{ dueAt: null }, { dueAt: { gt: dueAt } }],
      },
      data: { dueAt },
    });
    if (row.state === "reversed" || row.replacesId) return summary;
  }
  // Coalesce repeated clicks and avoid interrupting an in-flight provider read.
  const nextCheck = new Date(
    Math.max(Date.now(), row.updatedAt.getTime() + 15000),
  );
  if (!row.nextCheck || row.nextCheck > nextCheck) {
    await tx.testCheckout.updateMany({
      where: { id, version: row.version },
      data: { nextCheck },
    });
  }
  return summary;
}
