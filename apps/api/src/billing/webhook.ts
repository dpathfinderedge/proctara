import { createHmac, timingSafeEqual } from "node:crypto";
import express from "express";
import { z } from "zod";
import { checkoutStatus } from "@proctara/contracts";
import type { Environment } from "../config.js";
import type { Tx } from "../identity/tenancy.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { IdentityError } from "../identity/errors.js";
import { logger } from "../logger.js";
import { parseProviderJson, testKey, transactionId } from "./paystack.js";
import { planIdentity, subscriptionCode } from "./paystack-subscriptions.js";

const hex = /^[a-f0-9]{128}$/;
export function signed(
  env: Environment,
  raw: Buffer,
  signature?: string,
  legacy?: string,
) {
  const key = testKey(env);
  if (!key) return false;
  const secret = env.PAYSTACK_TEST_WEBHOOK_SECRET;
  if (!secret) {
    return (
      !!legacy &&
      hex.test(legacy) &&
      timingSafeEqual(
        Buffer.from(legacy, "hex"),
        createHmac("sha512", key).update(raw).digest(),
      )
    );
  }
  const parts = signature?.split(",").map((s) => s.trim()) ?? [];
  const timestamps = parts.filter((s) => s.startsWith("t="));
  const timestamp = timestamps[0]?.slice(2);
  if (
    timestamps.length !== 1 ||
    !timestamp ||
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300
  )
    return false;
  const expected = createHmac("sha512", secret)
    .update(timestamp + ".")
    .update(raw)
    .digest();
  return parts.some((part) => {
    const match = /^v1=whk_[a-zA-Z0-9_-]+:([a-f0-9]{128})$/.exec(part);
    return (
      !!match?.[1] && timingSafeEqual(Buffer.from(match[1], "hex"), expected)
    );
  });
}

const notification = z.object({
  event: z.literal("charge.success"),
  data: z.object({
    reference: checkoutStatus.shape.reference,
    id: transactionId,
    domain: z.literal("test"),
  }),
});

const subscriptionEvent = z.object({
  event: z.enum([
    "subscription.create",
    "subscription.enable",
    "subscription.disable",
    "subscription.not_renew",
    "invoice.create",
    "invoice.update",
    "invoice.payment_failed",
  ]),
  data: z.object({
    domain: z.literal("test"),
    id: transactionId.optional(),
    invoice_code: z
      .string()
      .regex(/^INV_[a-zA-Z0-9_-]{4,100}$/)
      .optional(),
    subscription_code: subscriptionCode.optional(),
    subscription: z.object({ subscription_code: subscriptionCode }).optional(),
  }),
});

const checkoutCustomer = z
  .object({
    id: transactionId,
    email: z
      .email()
      .endsWith("@example.com")
      .transform((email) => email.slice(0, -"@example.com".length))
      .pipe(checkoutStatus.shape.reference),
  })
  .transform(({ id, email }) => ({ id, reference: email }));

const earlyCreation = z.object({
  data: z.object({
    customer: checkoutCustomer,
    plan: z.unknown(),
    amount: checkoutStatus.shape.amountMinor,
    currency: checkoutStatus.shape.currency.optional(),
    invoice_limit: z.literal(3).optional(),
  }),
});

// A later charge gets its own reference. The checkout-specific synthetic
// customer and the previously verified subscription identify the workspace.
// No amount, status or transaction link from the callback enters the ledger.
const renewalCharge = z.object({
  event: z.literal("charge.success"),
  data: z.object({
    domain: z.literal("test"),
    status: z.literal("success"),
    id: transactionId,
    reference: z.string().min(1).max(160),
    customer: checkoutCustomer,
    amount: checkoutStatus.shape.amountMinor,
    currency: checkoutStatus.shape.currency,
    plan: z.union([
      z.string(),
      z.object({ plan_code: z.string() }).transform((p) => p.plan_code),
    ]),
  }),
});

const transientCode = z.enum([
  "P1001",
  "P1002",
  "P1017",
  "P2024",
  "P2034",
  "40001",
  "40P01",
  "ECONNRESET",
  "ETIMEDOUT",
]);

function persistenceFailure(error: unknown) {
  if (error instanceof Error && error.message === "Query read timeout")
    return "query_timeout";
  const code = transientCode.safeParse(
    error && typeof error === "object" && "code" in error
      ? error.code
      : undefined,
  );
  return code.success ? code.data : "unexpected";
}

async function persistSignal(
  db: PrismaClient,
  event: "charge.success" | z.infer<typeof subscriptionEvent>["event"],
  write: (tx: Tx) => Promise<void>,
) {
  // The unique event and worker schedule commit together. Even if the
  // connection dropped after commit, replay cannot schedule the signal twice.
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction(write);
    } catch (error) {
      const reason = persistenceFailure(error);
      const diagnostic = { event, reason, attempt };
      if (attempt === 1 && reason !== "unexpected") {
        logger.warn(diagnostic, "Retrying Paystack test webhook persistence");
        continue;
      }
      // Never forward provider bytes or driver messages into logs or responses.
      logger.error(diagnostic, "Paystack test webhook persistence failed");
      throw new IdentityError(
        reason === "unexpected" ? 500 : 503,
        "WEBHOOK_UNAVAILABLE",
        "Payment notification could not be recorded.",
      );
    }
  }
}

async function recordSignal(
  tx: Tx,
  checkoutId: string,
  kind: string,
  providerId: string,
) {
  const stored = await tx.testPaymentEvent.createMany({
    data: [{ checkoutId, kind, providerId }],
    skipDuplicates: true,
  });
  return stored.count > 0;
}

async function wakeCheckout(
  tx: Tx,
  checkoutId: string,
  kind: string,
  providerId: string,
) {
  if (!(await recordSignal(tx, checkoutId, kind, providerId))) return;
  await tx.testCheckout.updateMany({
    where: {
      id: checkoutId,
      replacesId: null,
      state: { notIn: ["queued", "initializing", "reversed"] },
    },
    data: { nextCheck: new Date(), version: { increment: 1 } },
  });
}

async function wakeRenewal(
  tx: Tx,
  checkoutId: string,
  kind: string,
  providerId: string,
  includeClosed: boolean,
) {
  if (!(await recordSignal(tx, checkoutId, kind, providerId))) return;
  await tx.testRenewal.updateMany({
    where: {
      checkoutId,
      ...(includeClosed
        ? {}
        : { state: { notIn: ["cancelled", "completed"] } }),
    },
    data: { dueAt: new Date(), failures: 0, version: { increment: 1 } },
  });
}

async function signalCharge(
  db: PrismaClient,
  data: z.infer<typeof renewalCharge>["data"],
) {
  if (data.reference === data.customer.reference) return;
  await persistSignal(db, "charge.success", async (tx) => {
    const rows = await tx.testCheckout.findMany({
      where: {
        OR: [
          { reference: data.customer.reference },
          { customerReference: data.customer.reference },
        ],
        amountMinor: data.amount,
        currency: data.currency,
        renewal: {
          customerId: data.customer.id,
          planCode: data.plan,
          subscriptionCode: { not: null },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 4,
      select: { id: true, providerId: true, replacesId: true },
    });
    // A switch reuses the same synthetic customer. Only a matching invoice
    // on an independently verified subscription can confirm this payment.
    for (const row of rows) {
      if ((!row.providerId && !row.replacesId) || row.providerId === data.id)
        continue;
      await wakeRenewal(tx, row.id, "renewal.charge", data.id, true);
    }
  });
}

async function signalDiscovery(tx: Tx, event: unknown, providerId: string) {
  // A creation event can precede the charge. Its synthetic customer can
  // identify a checkout to recheck, never a subscription to attach.
  const parsed = earlyCreation.safeParse(event);
  if (!parsed.success) return;
  const { customer, amount, plan } = parsed.data.data;
  const row = await tx.testCheckout.findUnique({
    where: {
      reference: customer.reference,
      amountMinor: amount,
      state: { notIn: ["queued", "initializing", "reversed"] },
      renewal: {
        subscriptionCode: null,
        OR: [{ customerId: null }, { customerId: customer.id }],
      },
    },
    select: {
      id: true,
      amountMinor: true,
      currency: true,
      cadence: true,
      renewal: { select: { customerId: true, planCode: true } },
    },
  });
  if (
    !row?.renewal ||
    !planIdentity(row, row.renewal.planCode).safeParse(plan).success
  )
    return;
  if (row.renewal.customerId)
    await wakeRenewal(tx, row.id, "subscription.create", providerId, false);
  else await wakeCheckout(tx, row.id, "subscription.create", providerId);
}

async function signalSubscription(db: PrismaClient, event: unknown) {
  const parsed = subscriptionEvent.safeParse(event);
  if (!parsed.success) return;
  const { data, event: kind } = parsed.data;
  const code = kind.startsWith("subscription.")
    ? data.subscription_code
    : data.subscription?.subscription_code;
  const isInvoice = kind.startsWith("invoice.");
  const providerId = isInvoice ? (data.invoice_code ?? data.id) : data.id;
  if (!code || !providerId) return;
  await persistSignal(db, kind, async (tx) => {
    const renewal = await tx.testRenewal.findUnique({
      where: { subscriptionCode: code },
      select: { checkoutId: true },
    });
    if (renewal)
      await wakeRenewal(tx, renewal.checkoutId, kind, providerId, isInvoice);
    else if (kind === "subscription.create")
      await signalDiscovery(tx, event, providerId);
  });
}

export function registerWebhook(
  api: express.Router,
  db: PrismaClient,
  env: Environment,
) {
  api.post(
    "/webhooks/paystack",
    express.raw({ type: "application/json", limit: "256kb", inflate: false }),
    async (req, res) => {
      res.set("Cache-Control", "no-store");
      if (!testKey(env)) return res.sendStatus(404);
      if (
        !Buffer.isBuffer(req.body) ||
        !signed(
          env,
          req.body,
          req.get("paystack-signature"),
          req.get("x-paystack-signature"),
        )
      )
        return res.sendStatus(401);
      let event: unknown;
      try {
        event = parseProviderJson(req.body.toString("utf8"));
      } catch {
        return res.sendStatus(400);
      }
      const parsed = notification.safeParse(event);
      if (parsed.success) {
        const { event: kind, data } = parsed.data;
        // An authenticated event is a reconciliation signal only. The provider
        // lookup must independently match the immutable local checkout.
        await persistSignal(db, kind, async (tx) => {
          const row = await tx.testCheckout.findUnique({
            where: { reference: data.reference },
            select: { id: true },
          });
          if (row) await wakeCheckout(tx, row.id, kind, data.id);
        });
      } else {
        const charge = renewalCharge.safeParse(event);
        if (charge.success) await signalCharge(db, charge.data.data);
        else await signalSubscription(db, event);
      }
      return res.sendStatus(200);
    },
  );
}
