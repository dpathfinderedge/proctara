import { z } from "zod";
import { checkoutLink } from "@proctara/contracts";
import type { TestCheckout, TestRenewal } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";

export function testKey(env: Environment) {
  if (
    ["development", "test"].includes(env.APP_ENV) &&
    env.PAYSTACK_TEST_SECRET_KEY?.startsWith("sk_test_")
  )
    return env.PAYSTACK_TEST_SECRET_KEY;
}

// Paystack transaction IDs can exceed Number.MAX_SAFE_INTEGER. Read their
// original decimal tokens before the JS number representation loses bits.
export function parseProviderJson(text: string): unknown {
  return JSON.parse(
    text,
    (key: string, value: unknown, context?: { source?: string }) =>
      ["id", "customer", "transaction", "subscription"].includes(key) &&
      typeof value === "number"
        ? context?.source
        : value,
  );
}
export const transactionId = z
  .string()
  .regex(/^[1-9]\d{0,19}$/)
  .pipe(z.string().refine((id) => BigInt(id) <= 18446744073709551615n));

export async function paystackRequest(
  env: Environment,
  path: string,
  body?: object,
) {
  const key = testKey(env);
  if (!key) throw Error("Test payments disabled");
  const response = await fetch("https://api.paystack.co/" + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok || !response.body) throw Error("Paystack request failed");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 262144) throw Error("Paystack response too large");
    chunks.push(chunk);
  }
  return parseProviderJson(Buffer.concat(chunks).toString("utf8"));
}

export const customer = (row: TestCheckout) =>
  (row.customerReference ?? row.reference) + "@example.com";
const metadata = (row: TestCheckout) => ({
  binding: row.binding,
  tier: row.tier,
  cadence: row.cadence,
});

export function checkoutUrl(code: string) {
  return checkoutLink.parse({ url: "https://checkout.paystack.com/" + code });
}

type Payment = TestCheckout & { renewal?: TestRenewal | null };
export async function initialize(env: Environment, row: Payment) {
  const result = await paystackRequest(env, "transaction/initialize", {
    ...(row.renewal
      ? { plan: row.renewal.planCode, invoice_limit: 3, channels: ["card"] }
      : {}),
    amount: String(row.amountMinor),
    currency: row.currency,
    email: customer(row),
    reference: row.reference,
    callback_url: env.WEB_ORIGIN + "/workspace/billing",
    metadata: JSON.stringify({
      ...metadata(row),
      ...(row.renewal ? { testPlan: row.renewal.planCode } : {}),
    }),
  });
  const { data } = z
    .object({
      status: z.literal(true),
      data: z.object({
        reference: z.literal(row.reference),
        access_code: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        authorization_url: z.string(),
      }),
    })
    .parse(result);
  if (checkoutUrl(data.access_code).url !== data.authorization_url)
    throw Error("Unexpected checkout URL");
  return data.access_code;
}

export async function verify(env: Environment, row: Payment) {
  const result = await paystackRequest(
    env,
    "transaction/verify/" + encodeURIComponent(row.reference),
  );
  const { data } = z
    .object({ status: z.literal(true), data: z.unknown() })
    .parse(result);
  const parsed = z
    .object({
      domain: z.literal("test"),
      id: transactionId,
      reference: z.literal(row.reference),
      amount: z.literal(row.amountMinor),
      currency: z.literal(row.currency),
      status: z.enum([
        "success",
        "reversed",
        "failed",
        "abandoned",
        "ongoing",
        "pending",
        "processing",
        "queued",
      ]),
      customer: z.object({
        email: z.literal(customer(row)),
        id: transactionId.optional(),
      }),
      plan: z.unknown().optional(),
      metadata: z.unknown(),
    })
    .safeParse(data);
  if (!parsed.success) return null;
  const payment = parsed.data;
  if (row.providerId && row.providerId !== payment.id) return null;
  let fields = payment.metadata;
  if (typeof fields === "string") {
    try {
      fields = parseProviderJson(fields);
    } catch {
      return null;
    }
  }
  const expected = metadata(row);
  if (
    !z
      .object({
        binding: z.literal(expected.binding),
        tier: z.literal(expected.tier),
        cadence: z.literal(expected.cadence),
        ...(row.renewal ? { testPlan: z.literal(row.renewal.planCode) } : {}),
      })
      .safeParse(fields).success
  )
    return null;
  if (row.renewal && payment.status === "success") {
    const code = row.renewal.planCode;
    if (
      !payment.customer.id ||
      !z
        .union([z.literal(code), z.object({ plan_code: z.literal(code) })])
        .safeParse(payment.plan).success
    )
      return null;
    return {
      providerId: payment.id,
      status: payment.status,
      customerId: payment.customer.id,
    };
  }
  return { providerId: payment.id, status: payment.status };
}
