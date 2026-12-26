import { z } from "zod";
import { billingCadence } from "./billing.js";

const amount = z.int().min(5000).max(1000000);
export const checkoutSelection = z.strictObject({
  tier: z.enum(["starter", "professional"]),
  cadence: billingCadence,
});
export const checkoutRequest = checkoutSelection.extend({
  requestKey: z.uuid(),
  expectedAmountMinor: amount,
});
export const checkoutStatus = checkoutSelection.extend({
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
  items: z.array(checkoutStatus).max(10),
});
export const checkoutLink = z.strictObject({
  url: z
    .string()
    .regex(/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]{1,128}$/),
});
