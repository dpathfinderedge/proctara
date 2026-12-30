import { createHmac, randomInt, randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { expect, vi } from "vitest";
import type { Environment } from "../src/config.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import type { Actor } from "../src/identity/tenancy.js";
import { checkoutAction, requestCheckout } from "../src/billing/checkouts.js";
import { invoiceReceipt } from "../src/billing/test-invoices.js";
import { registerWebhook } from "../src/billing/webhook.js";
import { reconcileRenewals } from "../src/billing/test-renewals.js";
import { dispatchInvoiceNotices } from "../src/billing/invoice-notices.js";
import { createApp } from "../src/app.js";
import { checkFailedDelivery } from "./failed-delivery.js";
import { renewalPeriod } from "../src/billing/renewal-period.js";
import { effectiveOrganization } from "../src/identity/entitlements.js";

export async function checkRenewalCycle(
  db: PrismaClient,
  settings: Environment,
  admin: Actor,
) {
  const organizationId = admin.activeOrganizationId;
  if (!organizationId) throw Error("Missing workspace");
  const secret = "whsec_" + randomUUID();
  const plans = {
    starter_monthly: "PLN_monthly",
    starter_annual: "PLN_annual",
    professional_monthly: "PLN_promonth",
    professional_annual: "PLN_proyear",
  };
  const env = {
    ...settings,
    PAYSTACK_TEST_PLANS: plans,
    PAYSTACK_TEST_SECRET_KEY: "sk_test_" + randomUUID(),
    PAYSTACK_TEST_WEBHOOK_SECRET: secret,
    PAYSTACK_TEST_AMOUNT_KOBO: 10000,
  };
  const checkout = await db.$transaction((tx) =>
    requestCheckout(tx, admin, env, {
      tier: "starter",
      cadence: "monthly",
      recurring: true,
      requestKey: randomUUID(),
      expectedAmountMinor: 10000,
    }),
  );
  const where = { checkoutId: checkout.id };
  const customer = {
    id: randomInt(1, 1000000000),
    email: checkout.reference + "@example.com",
  };
  const subscription_code = "SUB_" + randomUUID();
  const plan = {
    plan_code: plans.starter_monthly,
    interval: "monthly",
    amount: 10000,
    currency: "NGN",
  };
  const original = String(randomInt(1000000000, 2000000000));
  const later = String(randomInt(2000000000, 3000000000));
  // Payment verified, but discovery has not linked the subscription yet.
  await db.testCheckout.update({
    where: { id: checkout.id },
    data: { state: "confirmed", providerId: original, nextCheck: null },
  });
  await db.testRenewal.update({
    where,
    data: {
      customerId: String(customer.id),
      state: "review",
      dueAt: new Date(Date.now() + 3600000),
    },
  });
  const renewal = () => db.testRenewal.findUniqueOrThrow({ where });
  const pay = { domain: "test", customer, amount: 10000, currency: "NGN" };
  const invoice = (month: number, transaction: string | null) => ({
    ...pay,
    id: 200 + month,
    subscription: 19,
    invoice_code: "INV_" + randomUUID(),
    transaction,
    paid: !!transaction,
    status: transaction ? "success" : "failed",
    period_start: new Date(Date.UTC(2027, month, 1)).toISOString(),
    period_end: new Date(Date.UTC(2027, month + 1, 1)).toISOString(),
  });
  const initial = invoice(0, original),
    failed = invoice(1, null),
    final = invoice(2, later);
  const history = [initial];
  let latest: object | undefined;
  let remote = "active";
  let scheduled = new Date(Date.now() + 600000);
  let laterAmount = 9900;
  const reference = "recurring-" + randomUUID();
  const reads = vi.fn(async (url: string, options: RequestInit) => {
    if (options.method !== "GET") throw Error("Unexpected payment write");
    const path = new URL(url).pathname;
    const ok = (data: unknown) => Response.json({ status: true, data });
    if (
      path === "/subscription" &&
      new URL(url).searchParams.get("customer") === String(customer.id)
    )
      return ok([{ ...pay, subscription_code, plan, quantity: 1 }]);
    if (path === "/subscription/" + subscription_code)
      return ok({
        ...pay,
        subscription_code,
        plan,
        id: 19,
        status: remote,
        next_payment_date: scheduled.toISOString(),
        invoices_history: history,
        most_recent_invoice: latest ?? history.at(-1),
      });
    if (path === "/transaction/" + original)
      return ok({
        ...pay,
        plan,
        id: original,
        reference: checkout.reference,
        status: "success",
        paid_at: initial.period_start,
      });
    if (path === "/transaction/" + later)
      return ok({
        ...pay,
        plan,
        id: later,
        reference,
        status: "success",
        amount: laterAmount,
        paid_at: final.period_start,
      });
    throw Error("Unexpected provider lookup");
  });
  vi.stubGlobal("fetch", reads);
  const api = express.Router();
  registerWebhook(api, db, env);
  const app = createApp(env.WEB_ORIGIN, async () => {}, api);
  const send = (event: string, data: object, age = 0) => {
    const raw = JSON.stringify({ event, data });
    const time = Math.floor(Date.now() / 1000) - age;
    const sig = createHmac("sha512", secret)
      .update(time + "." + raw)
      .digest("hex");
    return request(app)
      .post("/webhooks/paystack")
      .type("json")
      .set("Paystack-Signature", "t=" + time + ",v1=whk_test:" + sig)
      .send(raw);
  };
  const run = async () => {
    await reconcileRenewals(db, env);
    await dispatchInvoiceNotices(db, env);
  };
  const retry = async () => {
    expect((await renewal()).dueAt).not.toBeNull();
    await db.testRenewal.update({ where, data: { dueAt: new Date(0) } });
    await run();
  };
  const noticeCount = (billingState: "paid" | "attention") =>
    db.notice.count({
      where: { billingOrganizationId: organizationId, billingState },
    });
  const coverage = async (iso: string) =>
    renewalPeriod(
      (await renewal()).state,
      await db.testInvoice.findMany({
        where,
        take: 3,
        orderBy: { periodStart: "desc" },
      }),
      new Date(iso),
    );
  const created = { ...pay, plan, id: 19, subscription_code };
  const before = await renewal();
  await send("subscription.create", {
    ...created,
    customer: { ...customer, id: customer.id + 1 },
  }).expect(200);
  expect(await renewal()).toEqual(before);
  await send("subscription.create", created).expect(200);
  expect(await renewal()).toMatchObject({
    state: "review",
    subscriptionCode: null,
    version: before.version + 1,
  });
  expect(reads).not.toHaveBeenCalled();
  await run();
  expect(await renewal()).toMatchObject({
    state: "active",
    subscriptionCode: subscription_code,
    dueAt: scheduled,
  });
  // The due date can pass without a new invoice or a webhook. Only retry
  // provider reads, then return to hourly polling if the date stays stale.
  const checkSchedule = async (failures: number, delay: number) => {
    const earliest = Date.now() + delay;
    await retry();
    const current = await renewal();
    expect(current.failures).toBe(failures);
    expect(current.dueAt?.getTime()).toBeGreaterThanOrEqual(earliest);
    expect(current.dueAt?.getTime()).toBeLessThanOrEqual(Date.now() + delay);
  };
  scheduled = new Date(Date.now() - 120000);
  for (let attempt = 1; attempt <= 4; attempt++)
    await checkSchedule(attempt, 60000 * 2 ** (attempt - 1));
  await checkSchedule(0, 3600000);
  scheduled = new Date(Date.now() - 7200000);
  await checkSchedule(0, 3600000);
  expect(await db.testInvoice.count({ where })).toBe(1);
  expect(await noticeCount("paid")).toBe(0);
  const failure = () =>
    send("invoice.payment_failed", {
      ...failed,
      subscription: { subscription_code },
    });
  await checkFailedDelivery(db, checkout.id, failure);
  await run();
  // A signed failure can race ahead of Paystack's invoice history.
  expect((await renewal()).failures).toBe(1);
  expect(await noticeCount("attention")).toBe(0);
  expect(await db.testInvoice.count({ where })).toBe(1);
  expect(await coverage(failed.period_start)).toEqual({
    state: "expired",
    periodEnd: null,
  });
  history.push(failed);
  remote = "attention";
  scheduled = new Date(Date.now() + 600000);
  await retry();
  expect(await renewal()).toMatchObject({
    state: "attention",
    failures: 0,
    dueAt: scheduled,
  });
  const declined = await db.testInvoice.findUniqueOrThrow({
    where: { invoiceCode: failed.invoice_code },
  });
  expect(declined).toMatchObject({
    state: "attention",
    providerId: null,
    paidAt: null,
  });
  await expect(
    invoiceReceipt(db, admin, env, declined.id),
  ).rejects.toMatchObject({ status: 403 });
  const graceEnd = new Date("2027-02-04T00:00:00.000Z");
  const grace = await coverage(failed.period_start);
  expect(grace).toEqual({ state: "pastDue", periodEnd: graceEnd });
  expect(await coverage("2027-01-31T23:59:59.999Z")).toEqual({
    state: "active",
    periodEnd: new Date(failed.period_start),
  });
  expect(await coverage("2027-02-03T23:59:59.999Z")).toEqual(grace);
  expect(await coverage(graceEnd.toISOString())).toEqual({
    state: "expired",
    periodEnd: null,
  });
  await failure().expect(200);
  expect((await renewal()).dueAt).toEqual(scheduled);
  // Paystack's attention example includes a numeric paid flag and a
  // transaction. Neither is sufficient evidence for a receipt.
  const attention = {
    ...failed,
    status: "attention",
    transaction: String(randomInt(3000000000, 4000000000)),
    paid: 1,
  };
  latest = attention;
  await retry();
  // A success label without a transaction cannot resolve a verified failure.
  // Re-read the provider without discarding the original grace deadline.
  latest = { ...failed, status: "success", paid: true };
  scheduled = new Date(Date.now() + 7200000);
  for (let attempt = 1; attempt <= 4; attempt++)
    await checkSchedule(attempt, 60000 * 2 ** (attempt - 1));
  await checkSchedule(4, 3600000);
  await checkSchedule(4, 3600000);
  expect(await coverage(failed.period_start)).toEqual(grace);
  await expect(
    invoiceReceipt(db, admin, env, declined.id),
  ).rejects.toMatchObject({ status: 403 });
  latest = { ...failed, status: "pending" };
  await retry();
  expect(await coverage(failed.period_start)).toEqual(grace);
  latest = undefined;
  await retry();
  expect((await renewal()).failures).toBe(0);
  expect(await coverage(graceEnd.toISOString())).toEqual({
    state: "expired",
    periodEnd: null,
  });
  expect(
    reads.mock.calls.some(([path]) =>
      path.endsWith("/transaction/" + attention.transaction),
    ),
  ).toBe(false);
  expect(
    await db.auditEvent.count({
      where: {
        organizationId,
        targetId: declined.id,
        action: "invoice.attention",
      },
    }),
  ).toBe(1);
  expect(
    await db.testInvoice.findUniqueOrThrow({ where: { id: declined.id } }),
  ).toMatchObject({ state: "attention", providerId: null, paidAt: null });
  scheduled = new Date(Date.now() - 30000);
  await checkSchedule(1, 60000);
  expect(await noticeCount("attention")).toBe(1);
  remote = "complete";
  expect(await coverage(failed.period_start)).toEqual(grace);
  await send("subscription.disable", {
    domain: "test",
    subscription_code,
    id: 19,
  }).expect(200);
  await run();
  expect(await renewal()).toMatchObject({ state: "completed", dueAt: null });
  const charge = { ...pay, plan, id: later, reference, status: "success" };
  await send("charge.success", charge, 600).expect(401);
  for (const change of [
    { domain: "live" },
    { customer: { ...customer, id: customer.id + 1 } },
    { currency: "USD" },
    { amount: 1 },
    { plan: "PLN_other" },
    { id: original },
  ]) {
    await send("charge.success", { ...charge, ...change }).expect(200);
  }
  expect((await renewal()).dueAt).toBeNull();
  await Promise.all([
    send("charge.success", charge).expect(200),
    send("charge.success", charge).expect(200),
  ]);
  expect(
    await db.testPaymentEvent.count({ where: { ...where, providerId: later } }),
  ).toBe(1);
  // A signed charge is a prompt to read, even after completion. The provider
  // may return a stale snapshot without the final invoice on the first read.
  await run();
  expect(await renewal()).toMatchObject({ state: "completed", failures: 1 });
  expect(await db.testInvoice.count({ where })).toBe(2);
  expect(await noticeCount("paid")).toBe(0);
  history.push(final);
  remote = "active";
  await retry();
  const last = await db.testInvoice.findUniqueOrThrow({
    where: { invoiceCode: final.invoice_code },
  });
  expect(last.state).toBe("unverified");
  await expect(invoiceReceipt(db, admin, env, last.id)).rejects.toMatchObject({
    status: 403,
  });
  laterAmount = 10000;
  await retry();
  expect(await renewal()).toMatchObject({
    state: "completed",
    nextPaymentAt: null,
    dueAt: null,
  });
  expect(
    await db.$transaction((tx) => invoiceReceipt(tx, admin, env, last.id)),
  ).toMatchObject({ state: "paid", paidAt: final.period_start });
  await send("charge.success", charge).expect(200);
  expect((await renewal()).dueAt).toBeNull();
  const late = { ...final, subscription: { subscription_code } };
  await send("invoice.update", late).expect(200);
  await Promise.all([run(), run()]);
  expect(await noticeCount("paid")).toBe(1);
  expect(await noticeCount("attention")).toBe(1);
  expect(await db.testInvoice.count({ where })).toBe(3);
  expect(
    await db.auditEvent.count({
      where: { organizationId, targetId: last.id, action: "invoice.paid" },
    }),
  ).toBe(1);
  expect((await renewal()).dueAt).toBeNull();
  await db.$transaction((tx) =>
    checkoutAction(tx, admin, env, checkout.id, "verify"),
  );
  expect((await renewal()).dueAt).not.toBeNull();
  // The manual action also requests a separate original-payment check.
  // Leave no queued work for another test’s provider adapter.
  await db.testCheckout.update({
    where: { id: checkout.id },
    data: { nextCheck: null },
  });
  await retry();
  expect(await renewal()).toMatchObject({ state: "completed", dueAt: null });
  // An invoice can be signalled by its numeric ID. Missing invoices get
  // bounded follow-ups and a redelivery must not restart the retry window.
  const signal = {
    domain: "test",
    subscription: { subscription_code },
    id: final.id,
  };
  await send("invoice.update", signal).expect(200);
  await run();
  expect((await renewal()).dueAt).toBeNull();
  const missing = { ...signal, id: 999 };
  await send("invoice.update", missing).expect(200);
  await run();
  for (let attempts = 1; attempts <= 4; attempts++) {
    expect((await renewal()).failures).toBe(attempts);
    await retry();
  }
  expect((await renewal()).dueAt).toBeNull();
  await send("invoice.update", missing).expect(200);
  expect((await renewal()).dueAt).toBeNull();
  expect(await db.testInvoice.count({ where })).toBe(3);
  expect(await noticeCount("paid")).toBe(1);
  const restored = await coverage(final.period_start);
  expect(restored).toEqual({
    state: "cancelling",
    periodEnd: new Date(final.period_end),
  });
  // Only the isolated fixture applies the projected terms to the real
  // entitlement checks. A test checkout cannot grant commercial access.
  if (grace?.state !== "pastDue" || restored?.state !== "cancelling")
    throw Error("Missing periods");
  const rollback = Error("Undo entitlement fixture");
  await expect(
    db.$transaction(async (tx) => {
      const plan = await tx.plan.create({
        data: { id: randomUUID(), capabilities: ["cohortManagement"] },
      });
      const price = await tx.planPrice.create({
        data: {
          planId: plan.id,
          cadence: "monthly",
          amountMinor: 10000n,
          minorDigits: 2,
          currency: "NGN",
          effectiveAt: new Date(0),
        },
      });
      for (const period of [grace, restored]) {
        const org = await tx.organization.update({
          where: { id: organizationId },
          data: {
            periodEnd: period.periodEnd,
            subscriptionState: period.state,
            planId: plan.id,
            priceId: price.id,
          },
          include: { plan: true },
        });
        const before = await effectiveOrganization(
          tx,
          org,
          new Date(period.periodEnd.getTime() - 1),
        );
        expect(before.plan.capabilities).toContain("cohortManagement");
        const after = await effectiveOrganization(tx, org, period.periodEnd);
        expect(after.planId).toBe("free");
        expect(after.plan.capabilities).not.toContain("cohortManagement");
      }
      throw rollback;
    }),
  ).rejects.toBe(rollback);
  expect(
    (await db.organization.findUniqueOrThrow({ where: { id: organizationId } }))
      .planId,
  ).toBe("free");
  expect(
    reads.mock.calls.every(([, options]) => options.method === "GET"),
  ).toBe(true);
}
