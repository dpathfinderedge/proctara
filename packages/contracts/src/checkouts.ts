import { z } from "zod";
import { billingCadence } from "./billing.js";

const amount = z.int().min(5000).max(1000000);
export const checkoutSelection = z.strictObject({
  tier: z.enum(["starter", "professional"]),
  cadence: billingCadence,
  recurring: z.boolean().optional(),
});
export const checkoutRequest = checkoutSelection.extend({
  replacement: z
    .strictObject({ checkoutId: z.uuid(), startsAt: z.iso.datetime() })
    .optional(),
  requestKey: z.uuid(),
  expectedAmountMinor: amount,
});
export const renewalStatus = z.strictObject({
  period: z
    .discriminatedUnion("state", [
      z.strictObject({
        state: z.enum(["active", "cancelling", "pastDue"]),
        periodEnd: z.iso.datetime(),
      }),
      z.strictObject({ state: z.literal("expired"), periodEnd: z.null() }),
    ])
    .nullable()
    .optional(),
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
    startsAt: z.iso.datetime().optional(),
    canReplace: z.boolean().optional(),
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
  recurringBlocked: z.boolean(),
  asOf: z.iso.datetime(),
  amountMinor: amount.nullable(),
  recurringEnabled: z.boolean(),
  items: z.array(checkoutStatus).max(10),
});
export const testInvoice = checkoutSelection.omit({ recurring: true }).extend({
  id: z.uuid(),
  reference: checkoutStatus.shape.reference,
  amountMinor: amount,
  currency: z.literal("NGN"),
  state: z.enum(["pending", "attention", "unverified", "paid", "reversed"]),
  periodStart: z.iso.datetime(),
  periodEnd: z.iso.datetime(),
  paidAt: z.iso.datetime().nullable(),
  checkedAt: z.iso.datetime(),
});
export const testInvoicePage = z.strictObject({
  items: z.array(testInvoice).max(10),
  next: z.uuid().nullable(),
});
export const testReceipt = testInvoice.extend({
  state: z.literal("paid"),
  paidAt: z.iso.datetime(),
});
export const checkoutLink = z.strictObject({
  url: z
    .string()
    .regex(/^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9_-]{1,128}$/),
});
