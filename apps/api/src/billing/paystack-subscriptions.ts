import { invoiceSources } from "./paystack-invoices.js";
import { z } from "zod";
import type { Environment } from "../config.js";
import type { TestCheckout, TestRenewal } from "../generated/prisma/client.js";
import { customer, paystackRequest, transactionId } from "./paystack.js";

export function planIdentity(
  row: Pick<TestCheckout, "currency" | "amountMinor" | "cadence">,
  code: string,
) {
  return z.object({
    plan_code: z.literal(code),
    currency: z.literal(row.currency),
    amount: z.literal(row.amountMinor),
    interval: z.literal(row.cadence === "monthly" ? "monthly" : "annually"),
  });
}

export async function checkTestPlan(
  env: Environment,
  row: TestCheckout,
  code: string,
) {
  // Paystack uses the plan price in preference to the submitted amount.
  const response = await paystackRequest(
    env,
    "plan/" + encodeURIComponent(code),
  );
  return z
    .object({
      status: z.literal(true),
      data: planIdentity(row, code).extend({
        domain: z.literal("test"),
        name: z.literal(
          "Proctara sandbox " + row.tier + " " + row.cadence + " NGN 100 v1",
        ),
        invoice_limit: z.literal(3),
        send_invoices: z.literal(false),
        send_sms: z.literal(false),
      }),
    })
    .safeParse(response).success;
}

export const subscriptionCode = z.string().regex(/^SUB_[A-Za-z0-9_-]{4,100}$/);
const statuses = {
  active: "active",
  attention: "attention",
  "non-renewing": "nonRenewing",
  cancelled: "cancelled",
  completed: "completed",
  complete: "completed",
} as const;
type Renewal = TestRenewal & { checkout: TestCheckout };

export async function readSubscription(env: Environment, row: Renewal) {
  const { checkout, customerId, planCode } = row;
  if (!customerId || !transactionId.safeParse(customerId).success) return null;
  const identity = z.object({
    customer: z.object({
      id: z.literal(customerId),
      email: z.literal(customer(checkout)),
    }),
    plan: z.object({ plan_code: z.literal(planCode) }),
    subscription_code: subscriptionCode,
  });
  let code = row.subscriptionCode;
  if (!code) {
    // Each checkout has its own synthetic customer. Never guess between matches.
    const result = await paystackRequest(
      env,
      "subscription?customer=" + customerId + "&perPage=2",
    );
    const list = z
      .object({ status: z.literal(true), data: z.array(z.unknown()) })
      .parse(result);
    if (!list.data.length) throw Error("Subscription pending");
    const match = identity
      .extend({ domain: z.literal("test"), quantity: z.literal(1) })
      .safeParse(list.data[0]);
    if (list.data.length !== 1 || !match.success) return null;
    code = match.data.subscription_code;
  }
  const result = await paystackRequest(
    env,
    "subscription/" + subscriptionCode.parse(code),
  );
  const response = z
    .object({
      status: z.literal(true),
      data: identity.extend({
        id: z.unknown().optional(),
        invoices_history: z.unknown().optional(),
        most_recent_invoice: z.unknown().optional(),
        domain: z.literal("test"),
        subscription_code: z.literal(code),
        plan: planIdentity(checkout, planCode),
        amount: z.literal(checkout.amountMinor),
        quantity: z.literal(1).optional(),
        status: z.enum([
          "active",
          "attention",
          "non-renewing",
          "cancelled",
          "completed",
          "complete",
        ]),
        next_payment_date: z.iso.datetime({ offset: true }).nullish(),
        email_token: z.string().min(1).max(512).nullish(),
        authorization: z.unknown().optional(),
      }),
    })
    .safeParse(result);
  if (!response.success) return null;
  const { data } = response.data;
  const state = statuses[data.status];
  const renewable = state === "active" || state === "attention";
  return {
    code,
    state,
    invoices: invoiceSources(data, row),
    renewable,
    nextPaymentAt:
      renewable && data.next_payment_date
        ? new Date(data.next_payment_date)
        : null,
    token: data.email_token,
    authorization: z
      .object({
        channel: z.literal("card"),
        reusable: z.literal(true),
        authorization_code: z.string().regex(/^AUTH_[a-zA-Z0-9_-]{4,128}$/),
      })
      .safeParse(data.authorization).data?.authorization_code,
    boundary: data.next_payment_date ? new Date(data.next_payment_date) : null,
  };
}

export async function disableSubscription(
  env: Environment,
  code: string,
  token: string,
) {
  const result = await paystackRequest(env, "subscription/disable", {
    code,
    token,
  });
  z.object({ status: z.literal(true) }).parse(result);
}
