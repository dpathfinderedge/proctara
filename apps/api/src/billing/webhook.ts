import { createHmac, timingSafeEqual } from "node:crypto";
import express from "express";
import { z } from "zod";
import { checkoutStatus } from "@proctara/contracts";
import type { Environment } from "../config.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { parseProviderJson, testKey, transactionId } from "./paystack.js";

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

const subscriptionCode = z.string().regex(/^SUB_[A-Za-z0-9_-]{4,100}$/);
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
  await db.$transaction(async (tx) => {
    // Initial discovery always comes from the verified checkout customer.
    const renewal = await tx.testRenewal.findUnique({
      where: { subscriptionCode: code },
      select: { checkoutId: true },
    });
    if (!renewal) return;
    const { checkoutId } = renewal;
    const stored = await tx.testPaymentEvent.createMany({
      data: [{ checkoutId, kind, providerId }],
      skipDuplicates: true,
    });
    if (stored.count)
      await tx.testRenewal.updateMany({
        where: {
          checkoutId,
          ...(isInvoice
            ? {}
            : { state: { notIn: ["cancelled", "completed"] } }),
        },
        data: { dueAt: new Date(), version: { increment: 1 } },
      });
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
        await db.$transaction(async (tx) => {
          const row = await tx.testCheckout.findUnique({
            where: { reference: data.reference },
            select: { id: true },
          });
          if (!row) return;
          const stored = await tx.testPaymentEvent.createMany({
            data: [{ checkoutId: row.id, providerId: data.id, kind }],
            skipDuplicates: true,
          });
          if (stored.count)
            await tx.testCheckout.updateMany({
              where: {
                id: row.id,
                state: { notIn: ["queued", "initializing", "reversed"] },
              },
              data: { nextCheck: new Date(), version: { increment: 1 } },
            });
        });
      } else await signalSubscription(db, event);
      return res.sendStatus(200);
    },
  );
}
