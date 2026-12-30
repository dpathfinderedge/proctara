import { createHmac, randomUUID } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { environment } from "../src/config.js";
import { signed } from "../src/billing/webhook.js";
import {
  missingRecoveryLink,
  monthEndPeriod,
} from "../src/billing/paystack-invoices.js";
import { renewalPeriod } from "../src/billing/renewal-period.js";
import { invoiceCanChange } from "../src/billing/test-invoices.js";
import {
  initialize,
  verify,
  transactionId,
  parseProviderJson,
} from "../src/billing/paystack.js";
import type { TestCheckout } from "../src/generated/prisma/client.js";

const key = "sk_test_" + randomUUID();
const secret = "whsec_" + randomUUID();
const settings = {
  APP_ENV: "test",
  WEB_ORIGIN: "https://app.example.com",
  AUTH_SECRET: randomUUID(),
  DATABASE_URL: "postgresql://localhost/isolated",
  REDIS_URL: "redis://localhost",
  PAYSTACK_TEST_SECRET_KEY: key,
};
const env = environment.parse(settings);
const row: TestCheckout = {
  replacesId: null,
  startsAt: null,
  customerReference: null,
  id: randomUUID(),
  reference: "pt-test-" + randomUUID(),
  binding: randomUUID(),
  organizationId: randomUUID(),
  membershipId: randomUUID(),
  sessionId: randomUUID(),
  requestKey: randomUUID(),
  planId: "starter",
  tier: "starter",
  cadence: "monthly",
  amountMinor: 10000,
  currency: "NGN",
  state: "pending",
  providerId: null,
  sealedCode: null,
  version: 0,
  attempts: 0,
  nextCheck: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  expiresAt: new Date(),
};
const metadata = { binding: row.binding, tier: row.tier, cadence: row.cadence };
const payment = {
  id: "18446744073709551615",
  domain: "test",
  status: "success",
  reference: row.reference,
  metadata,
  customer: { email: row.reference + "@example.com" },
  amount: 10000,
  currency: "NGN",
};
const reply = (data: unknown) => Response.json({ status: true, data });
afterEach(() => {
  vi.unstubAllGlobals();
});

test("a missing recovery link preserves failure while a linked mismatch is flagged", () => {
  expect(missingRecoveryLink("attention", "unverified", null)).toBe(true);
  expect(missingRecoveryLink("attention", "unverified", "123")).toBe(false);
  expect(missingRecoveryLink("pending", "unverified", null)).toBe(false);
  expect(invoiceCanChange("attention", "unverified")).toBe(true);
  expect(invoiceCanChange("attention", "pending")).toBe(false);
  expect(invoiceCanChange("attention", "paid")).toBe(true);
  expect(invoiceCanChange("attention", "reversed")).toBe(true);
  expect(invoiceCanChange("paid", "attention")).toBe(false);
});

test("month-end coverage waits for both the agreed switch and payment", () => {
  const startsAt = new Date("2026-12-31T09:39:00Z");
  const period = monthEndPeriod(startsAt, "monthly");
  const periodEnd = new Date("2027-01-28T09:39:00Z");
  expect(period).toEqual({
    periodStart: new Date("2026-12-28T09:39:00Z"),
    periodEnd: new Date(periodEnd.getTime() - 1000),
  });
  if (!period) throw Error("Missing monthly period");
  expect(monthEndPeriod(period.periodStart, "monthly")).toBeNull();
  const offMinute = new Date(startsAt.getTime() + 1);
  expect(monthEndPeriod(offMinute, "monthly")).toBeNull();
  const paidAt = new Date(startsAt.getTime() + 389000);
  const coverage = (at: Date, settled = paidAt) =>
    renewalPeriod(
      "active",
      [{ ...period, state: "paid", providerId: payment.id, paidAt: settled }],
      at,
      startsAt,
    );
  expect(coverage(period.periodStart, period.periodStart)).toBeNull();
  expect(coverage(startsAt)).toBeNull();
  expect(coverage(paidAt)).toEqual({ state: "active", periodEnd });
  expect(coverage(periodEnd)).toEqual({ state: "expired", periodEnd: null });
});

test("hosted or live credentials and orphan endpoint secrets fail startup", () => {
  expect(
    environment.parse({ ...settings, PAYSTACK_TEST_SECRET_KEY: "" })
      .PAYSTACK_TEST_SECRET_KEY,
  ).toBeUndefined();
  const hosted = {
    ...settings,
    MAIL_FROM: "app@example.com",
    MAIL_MODE: "resend",
    RESEND_API_KEY: randomUUID(),
  };
  for (const APP_ENV of ["production", "staging"]) {
    expect(
      environment.safeParse({
        ...hosted,
        APP_ENV,
        PAYSTACK_TEST_SECRET_KEY: undefined,
      }).success,
    ).toBe(true);
    expect(environment.safeParse({ ...hosted, APP_ENV }).success).toBe(false);
  }
  expect(
    environment.safeParse({
      ...settings,
      PAYSTACK_TEST_SECRET_KEY: "sk_live_" + randomUUID(),
    }).success,
  ).toBe(false);
  expect(
    environment.safeParse({
      ...settings,
      PAYSTACK_TEST_SECRET_KEY: undefined,
      PAYSTACK_TEST_WEBHOOK_SECRET: secret,
    }).success,
  ).toBe(false);
});

test("recurring plans require four distinct test codes, the fixture amount and test-only credentials", () => {
  const plans = {
    starter_monthly: "PLN_monthly",
    starter_annual: "PLN_annual",
    professional_monthly: "PLN_promonth",
    professional_annual: "PLN_proyear",
  };
  const mapping = { ...settings, PAYSTACK_TEST_PLANS: JSON.stringify(plans) };
  expect(environment.parse(mapping).PAYSTACK_TEST_PLANS).toEqual(plans);
  for (const wrong of [
    "{",
    "null",
    "{}",
    JSON.stringify({ ...plans, starter_monthly: "../invalid" }),
    JSON.stringify({ ...plans, professional_monthly: plans.starter_monthly }),
  ])
    expect(
      environment.safeParse({ ...settings, PAYSTACK_TEST_PLANS: wrong })
        .success,
    ).toBe(false);
  expect(
    environment.safeParse({ ...mapping, PAYSTACK_TEST_SECRET_KEY: "" }).success,
  ).toBe(false);
  expect(
    environment.safeParse({ ...mapping, PAYSTACK_TEST_AMOUNT_KOBO: "5000" })
      .success,
  ).toBe(false);
});

test("signature authenticates original bytes, timestamp and rotation without legacy downgrade", () => {
  const modern = { ...env, PAYSTACK_TEST_WEBHOOK_SECRET: secret };
  const raw = Buffer.from('{ "data": 1 }');
  const legacy = createHmac("sha512", key).update(raw).digest("hex");
  const now = Math.floor(Date.now() / 1000);
  const sign = (t: number) =>
    "t=" +
    t +
    ",v1=whk_old:" +
    legacy +
    ",v1=whk_new:" +
    createHmac("sha512", secret)
      .update(t + ".")
      .update(raw)
      .digest("hex");
  expect(signed(env, raw, undefined, legacy)).toBe(true);
  expect(signed(env, Buffer.from('{"data":1}'), undefined, legacy)).toBe(false);
  expect(signed(modern, raw, sign(now))).toBe(true);
  for (const header of [
    undefined,
    sign(now - 305),
    sign(now + 305),
    sign(now) + ",t=" + now,
    sign(now).slice(0, -1),
  ])
    expect(signed(modern, raw, header, legacy)).toBe(false);
  expect(signed(modern, Buffer.from('{"data":1}'), sign(now))).toBe(false);
});

test("initialize refuses substituted references, access codes or redirect hosts", async () => {
  const initialized = {
    access_code: "code",
    authorization_url: "https://checkout.paystack.com/code",
    reference: row.reference,
  };
  for (const modified of [
    { reference: "other" },
    { access_code: "other" },
    { authorization_url: "https://example.test/code" },
  ]) {
    vi.stubGlobal("fetch", async () => reply({ ...initialized, ...modified }));
    await expect(initialize(env, row)).rejects.toThrow();
  }
});

test("only exact test payments match, including lossless provider identifiers", async () => {
  expect(parseProviderJson('{"id":18446744073709551615}')).toEqual({
    id: payment.id,
  });
  expect(
    parseProviderJson(
      '{"customer":18446744073709551615,"transaction":18446744073709551615,"subscription":18446744073709551615}',
    ),
  ).toEqual({
    customer: payment.id,
    transaction: payment.id,
    subscription: payment.id,
  });
  expect(transactionId.safeParse("18446744073709551616").success).toBe(false);
  for (const mismatch of [
    { domain: "live" },
    { amount: 9999 },
    { currency: "USD" },
    { reference: "other" },
    { id: "0" },
    { customer: { email: "different@example.com" } },
    { metadata: null },
    { metadata: { ...metadata, binding: randomUUID() } },
    { metadata: { ...metadata, tier: "professional" } },
    { metadata: { ...metadata, cadence: "annual" } },
  ]) {
    vi.stubGlobal("fetch", async () => reply({ ...payment, ...mismatch }));
    expect(await verify(env, row)).toBeNull();
  }
  vi.stubGlobal("fetch", async () =>
    reply({ ...payment, metadata: JSON.stringify(metadata) }),
  );
  expect(await verify(env, row)).toEqual({
    providerId: payment.id,
    status: "success",
  });
  expect(await verify(env, { ...row, providerId: "23" })).toBeNull();
});
