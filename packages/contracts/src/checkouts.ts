import { z } from "zod";
import { billingCadence } from "./billing.js";

const amount = z.int().min(5000).max(1000000);
export const checkoutSelection = z.strictObject({
  tier: z.enum(["starter", "professional"]),
  cadence: billingCadence,
  recurring: z.boolean().optional(),
});
export const checkoutRequest = checkoutSelection.extend({
  requestKey: z.uuid(),
  expectedAmountMinor: amount,
});
export const renewalStatus = z.strictObject({
  state: z.enum([
    "waiting",
    "active",
    "attention",
    "nonRenewing",
    "cancelled",
    "completed",
    "review",
    "unstarted",
  ]),
  nextPaymentAt: z.iso.datetime().nullable(),
  checkedAt: z.iso.datetime().nullable(),
  stopping: z.boolean(),
});
export const checkoutStatus = checkoutSelection
  .omit({ recurring: true })
  .extend({
    renewal: renewalStatus.nullable(),
    id: z.uuid(),
    reference: z.string().regex(/^pt-test-[a-f0-9-]{36}$/),
    state: z.enum([
      "queued",
      "initializing",
      "pending",
      "confirmed",
      "cancelled",
      "failed",
      "reversed",
      "review",
    ]),
    amountMinor: amount,
    currency: z.literal("NGN"),
    createdAt: z.iso.datetime(),
    canOpen: z.boolean(),
    canCheck: z.boolean(),
  });
export const checkoutList = z.strictObject({
  amountMinor: amount.nullable(),
  recurringEnabled: z.boolean(),
  items: z.array(checkoutStatus).max(10),
});
export const checkoutLink = z.strictObject({
  url: z
    .string()
    .regex(/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]{1,128}$/),
});
