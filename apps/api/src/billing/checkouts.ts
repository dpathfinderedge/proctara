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
import type { TestCheckout } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { audit, workspace, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { checkoutUrl, testKey } from "./paystack.js";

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

function status(row: TestCheckout, memberId: string) {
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
    id,
    reference,
    state,
    tier,
    cadence,
    amountMinor,
    currency,
    createdAt: createdAt.toISOString(),
    canOpen:
      row.membershipId === memberId &&
      state === "pending" &&
      !!row.sealedCode &&
      row.expiresAt > new Date(),
    canCheck: !["queued", "initializing", "reversed"].includes(state),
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
  if (!testKey(env)) return { amountMinor: null, items: [] };
  const rows = await tx.testCheckout.findMany({
    where: { organizationId: member.organizationId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 10,
  });
  return checkoutList.parse({
    amountMinor: fixtureAmount(env),
    items: rows.map((row) => status(row, member.id)),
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
  const { tier, cadence, requestKey, expectedAmountMinor } =
    checkoutRequest.parse(input);
  const { organizationId } = member;
  const existing = await tx.testCheckout.findUnique({
    where: { organizationId_requestKey: { organizationId, requestKey } },
  });
  if (existing) {
    if (
      existing.membershipId !== member.id ||
      existing.tier !== tier ||
      existing.cadence !== cadence ||
      existing.amountMinor !== expectedAmountMinor
    )
      throw new IdentityError(
        409,
        "CHECKOUT_CONFLICT",
        "Start a new test for a different selection.",
      );
    return status(existing, member.id);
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
    data: {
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
  await audit(tx, actor.user.id, organizationId, "checkout.requested", row.id);
  return status(row, member.id);
}

export async function checkoutAction(
  tx: Tx,
  actor: Actor,
  env: Environment,
  id: string,
  action: "open" | "verify",
) {
  const member = await admin(tx, actor);
  if (!testKey(env)) throw denied();
  const { organizationId } = member;
  const row = await tx.testCheckout.findFirst({
    where: { id, organizationId },
  });
  if (!row) throw denied();
  const summary = status(row, member.id);
  if (action === "open") {
    if (!summary.canOpen || !row.sealedCode) throw denied();
    const link = checkoutUrl(unsealCode(env, row.reference, row.sealedCode));
    await audit(tx, actor.user.id, organizationId, "checkout.opened", id);
    return link;
  }
  if (!summary.canCheck) throw denied();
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
