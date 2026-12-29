import { competingInvoices } from "./competing-invoices.js";
import { checkReplacement } from "./replacement.js";
import { checkSchedule } from "./schedule.js";
import { checkRenewalCycle } from "./renewal-cycle.js";
import { createHmac, randomUUID, randomInt } from "node:crypto";
import { expect, test, vi } from "vitest";
import express from "express";
import request from "supertest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision } from "../src/identity/tenancy.js";
import {
  listCheckouts,
  requestCheckout,
  checkoutAction,
} from "../src/billing/checkouts.js";
import { listInvoices, invoiceReceipt } from "../src/billing/test-invoices.js";
import { registerWebhook } from "../src/billing/webhook.js";
import { reconcileCheckouts } from "../src/billing/reconcile.js";

async function account(db: ReturnType<typeof services>["db"], userId: string) {
  await db.user.create({
    data: {
      id: userId,
      name: "Payment fixture",
      email: userId + "@example.test",
      emailVerified: true,
    },
  });
  await db.session.create({
    data: {
      id: userId,
      userId,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  await db.$transaction(async (tx) =>
    provision(tx, await principal(tx, userId), "Test workspace", randomUUID()),
  );
  return principal(db, userId);
}

test.each(["success", "timeout", "logout", "late", "month-end"] as const)(
  "schedules a stopped subscription change safely on %s",
  async (mode) => {
    const env = readEnvironment();
    if (env.APP_ENV !== "test") throw Error("Use isolated test services");
    const deps = services(env);
    try {
      await checkSchedule(
        deps.db,
        env,
        await account(deps.db, randomUUID()),
        await account(deps.db, randomUUID()),
        mode,
      );
    } finally {
      vi.unstubAllGlobals();
      await deps.close();
    }
  },
  60000,
);

test("recurring checkouts respect existing periods and recheck late settlements", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services");
  const deps = services(env);
  try {
    await checkReplacement(
      deps.db,
      env,
      await account(deps.db, randomUUID()),
      await account(deps.db, randomUUID()),
    );
  } finally {
    vi.unstubAllGlobals();
    await deps.close();
  }
}, 60000);

test("timestamped signals recover delayed recurring charges after subscription completion", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services");
  const deps = services(env);
  try {
    await checkRenewalCycle(deps.db, env, await account(deps.db, randomUUID()));
  } finally {
    vi.unstubAllGlobals();
    await deps.close();
  }
}, 60000);

test("a recurring transaction belongs to one invoice even across competing tenants", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services");
  const deps = services(env);
  try {
    const admins = await Promise.all([
      account(deps.db, randomUUID()),
      account(deps.db, randomUUID()),
    ]);
    await competingInvoices(deps.db, env, admins);
  } finally {
    await deps.close();
  }
}, 30000);

test("tenant-bound test ledger handles retries, access changes and out-of-order signals", async () => {
  const settings = readEnvironment();
  if (settings.APP_ENV !== "test") throw Error("Use isolated test services");
  const key = "sk_test_" + randomUUID();
  const env = {
    ...settings,
    PAYSTACK_TEST_SECRET_KEY: key,
    PAYSTACK_TEST_WEBHOOK_SECRET: undefined,
    PAYSTACK_TEST_AMOUNT_KOBO: 10000,
  };
  const deps = services(env);
  const { db } = deps;
  const id = randomUUID();
  const providerId = randomInt(1, 1000000000);
  let responseStatus = "pending";
  let amount = 10000;
  const code = "sample_code";
  const transport = vi.fn(
    async (url: string, options: RequestInit): Promise<Response> => {
      if (url.endsWith("/initialize")) {
        const data = JSON.parse(String(options.body));
        return Response.json({
          status: true,
          data: {
            reference: data.reference,
            access_code: code,
            authorization_url: "https://checkout.paystack.com/" + code,
          },
        });
      }
      const init = JSON.parse(String(transport.mock.calls[0]?.[1].body));
      return Response.json({
        status: true,
        data: {
          reference: init.reference,
          id: providerId,
          domain: "test",
          currency: "NGN",
          amount,
          status: responseStatus,
          metadata: JSON.parse(init.metadata),
          customer: { email: init.email },
          authorization: { signature: "never-persist-this" },
        },
      });
    },
  );
  vi.stubGlobal("fetch", transport);
  try {
    const admin = await account(db, id);
    const other = await account(db, randomUUID());
    const organizationId = admin.activeOrganizationId;
    if (!organizationId) throw Error("No workspace");
    const input = {
      tier: "professional",
      cadence: "annual",
      requestKey: randomUUID(),
      expectedAmountMinor: 10000,
    };
    const create = (body: unknown) =>
      db.$transaction((tx) => requestCheckout(tx, admin, env, body));
    await expect(create({ ...input, organizationId })).rejects.toThrow();
    await expect(create({ ...input, tier: "enterprise" })).rejects.toThrow();
    await expect(
      create({ ...input, expectedAmountMinor: 5000 }),
    ).rejects.toMatchObject({ status: 409 });
    const [row, retry] = await Promise.all([create(input), create(input)]);
    expect(row).toEqual(retry);
    expect(row.state).toBe("queued");
    await expect(
      create({ ...input, cadence: "monthly" }),
    ).rejects.toMatchObject({ status: 409 });
    const where = { id: row.id };
    const run = () => reconcileCheckouts(db, env);
    await Promise.all([run(), run()]);
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, options] = transport.mock.calls[0] ?? [];
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer " + key },
    });
    const body = JSON.parse(String(options?.body));
    expect(body).toEqual({
      amount: "10000",
      currency: "NGN",
      reference: row.reference,
      email: row.reference + "@example.com",
      metadata: expect.any(String),
      callback_url: env.WEB_ORIGIN + "/workspace/billing",
    });
    expect(body.metadata).not.toContain(organizationId);
    const stored = () => db.testCheckout.findUniqueOrThrow({ where });
    expect((await stored()).sealedCode).not.toContain(code);
    expect(await checkoutAction(db, admin, env, row.id, "open")).toEqual({
      url: "https://checkout.paystack.com/" + code,
    });
    expect(JSON.stringify(await listCheckouts(db, admin, env))).not.toContain(
      code,
    );
    expect((await listCheckouts(db, other, env)).items).toHaveLength(0);
    for (const action of ["verify", "open"] as const)
      await expect(
        checkoutAction(db, other, env, row.id, action),
      ).rejects.toMatchObject({ status: 403 });
    const org = { id: organizationId };
    await db.organization.update({
      where: org,
      data: { requireAdminMfa: true },
    });
    await expect(
      checkoutAction(db, admin, env, row.id, "open"),
    ).rejects.toMatchObject({ code: "SECOND_FACTOR_REQUIRED" });
    await db.organization.update({
      where: org,
      data: { requireAdminMfa: false },
    });

    const api = express.Router();
    registerWebhook(api, db, env);
    const app = express().use(api);
    const payload = JSON.stringify(
      {
        event: "charge.success",
        data: {
          domain: "test",
          id: providerId,
          reference: row.reference,
          customer: "never-persist-this",
        },
      },
      null,
      2,
    );
    const send = (value: string) =>
      request(app)
        .post("/webhooks/paystack")
        .type("json")
        .set(
          "X-Paystack-Signature",
          createHmac("sha512", key).update(payload).digest("hex"),
        )
        .send(value);
    await send(payload + " ").expect(401);
    await Promise.all([send(payload).expect(200), send(payload).expect(200)]);
    expect((await stored()).state).toBe("pending");
    const events = await db.testPaymentEvent.findMany({
      where: { checkoutId: row.id },
    });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("never-persist-this");
    const check = async (expected: string) => {
      await db.testCheckout.update({ where, data: { nextCheck: new Date(0) } });
      await run();
      expect((await stored()).state).toBe(expected);
    };
    responseStatus = "success";
    amount = 9000;
    await run();
    expect((await stored()).state).toBe("review");
    amount = 10000;
    responseStatus = "failed";
    await check("failed");
    responseStatus = "success";
    await check("confirmed");
    responseStatus = "failed";
    await check("confirmed");
    expect((await stored()).sealedCode).toBeNull();
    responseStatus = "reversed";
    await check("reversed");
    await send(payload).expect(200);
    expect((await stored()).nextCheck).toBeNull();
    expect(
      (await db.organization.findUniqueOrThrow({ where: org })).planId,
    ).toBe("free");
    expect(
      await db.auditEvent.count({
        where: {
          organizationId,
          targetId: row.id,
          action: "checkout.confirmed",
        },
      }),
    ).toBe(1);

    const ambiguous = await create({ ...input, requestKey: randomUUID() });
    transport.mockRejectedValueOnce(Error("provider timeout"));
    await run();
    await db.testCheckout.update({
      where: { id: ambiguous.id },
      data: { nextCheck: new Date(0) },
    });
    await run();
    expect(transport.mock.calls.at(-1)?.[0]).toBe(
      "https://api.paystack.co/transaction/verify/" + ambiguous.reference,
    );
    expect(
      transport.mock.calls.filter(([path]) => path.endsWith("/initialize")),
    ).toHaveLength(2);
    const revoked = await create({ ...input, requestKey: randomUUID() });
    await db.session.delete({ where: { id } });
    await run();
    expect(
      (await db.testCheckout.findUniqueOrThrow({ where: { id: revoked.id } }))
        .state,
    ).toBe("cancelled");
    expect(
      transport.mock.calls.filter(([path]) => path.endsWith("/initialize")),
    ).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
    await deps.close();
  }
}, 60000);

test("recurring tests bind a single tenant and subscription, reconcile signed invoices and stop safely", async () => {
  const settings = readEnvironment();
  if (settings.APP_ENV !== "test") throw Error("Use isolated test services");
  const key = "sk_test_" + randomUUID();
  const plans = {
    starter_monthly: "PLN_monthly",
    starter_annual: "PLN_annual",
    professional_monthly: "PLN_promonth",
    professional_annual: "PLN_proyear",
  };
  const env = {
    ...settings,
    PAYSTACK_TEST_PLANS: plans,
    PAYSTACK_TEST_SECRET_KEY: key,
    PAYSTACK_TEST_WEBHOOK_SECRET: undefined,
    PAYSTACK_TEST_AMOUNT_KOBO: 10000,
  };
  const deps = services(env);
  const { db } = deps;
  const customerId = randomInt(1, 1000000000);
  const subscriptionCode = "SUB_" + randomUUID();
  const secret = randomUUID();
  const plan = {
    plan_code: plans.starter_monthly,
    name: "Proctara sandbox starter monthly NGN 100 v1",
    domain: "test",
    amount: 10000,
    currency: "NGN",
    interval: "monthly",
    invoice_limit: 3,
    send_invoices: false,
    send_sms: false,
  };
  let remote = "active";
  const invoiceCode = "INV_" + randomUUID();
  const paymentId = String(
    18446744070000000000n + BigInt(randomInt(1, 1000000000)),
  );
  const period = {
    period_start: "2027-01-27T12:00:00.000Z",
    period_end: "2027-02-27T12:00:00.000Z",
  };
  let invoiceStatus = "pending";
  let paymentState = "success";
  let checkoutState = "success";
  let invoicePrice = 10000;
  let transactionPrice = 9900;
  let delayed = false;
  let stops = 0;
  let starts = 0;
  let correctCustomer = false;
  let correctPrice = false;
  let correctPlan = false;
  let initialized:
    { email: string; reference: string; metadata: string } | undefined;
  const transaction = randomInt(1, 1000000000);
  const transport = vi.fn(async (url: string, options: RequestInit) => {
    const path = new URL(url).pathname;
    const reply = (data: unknown) => Response.json({ status: true, data });
    if (path === "/plan/" + plan.plan_code)
      return reply({ ...plan, amount: correctPrice ? 10000 : 12000 });
    if (path === "/transaction/initialize") {
      starts++;
      initialized = JSON.parse(String(options.body));
      return reply({
        reference: initialized?.reference,
        access_code: "test",
        authorization_url: "https://checkout.paystack.com/test",
      });
    }
    if (!initialized) throw Error("Unexpected provider call");
    const customer = { email: initialized.email, id: customerId };
    if (path === "/transaction/verify/" + initialized.reference)
      return reply({
        reference: initialized.reference,
        metadata: initialized.metadata,
        id: transaction,
        domain: "test",
        currency: "NGN",
        amount: 10000,
        status: checkoutState,
        customer,
        plan: correctPlan ? plan.plan_code : plans.starter_annual,
      });
    if (path === "/transaction/" + paymentId) {
      if (delayed) throw Error("Timeout verifying payment");
      return reply({
        domain: "test",
        id: paymentId,
        amount: transactionPrice,
        currency: "NGN",
        customer,
        reference: "renewal-test-" + transaction,
        plan: { plan_code: plan.plan_code },
        status: paymentState,
        paid_at: "2027-01-27T12:02:00.000Z",
      });
    }
    const invoice = {
      invoice_code: invoiceCode,
      domain: "test",
      status: invoiceStatus,
      amount: invoicePrice,
      paid: invoiceStatus === "success",
      ...period,
    };
    const details = {
      id: 8831,
      invoices_history: [invoice],
      most_recent_invoice: {
        ...invoice,
        customer: customerId,
        subscription: 8831,
        transaction: invoiceStatus === "success" ? paymentId : null,
      },
      customer,
      domain: "test",
      subscription_code: subscriptionCode,
      plan,
      amount: 10000,
      status: remote,
      next_payment_date: "2027-01-27T12:00:00.000Z",
      email_token: secret,
    };
    if (
      path === "/subscription" &&
      new URL(url).searchParams.get("customer") === String(customerId)
    )
      return reply([{ ...details, quantity: 1 }]);
    if (path === "/subscription/" + subscriptionCode)
      return reply({
        ...details,
        customer: correctCustomer
          ? customer
          : { ...customer, id: customerId + 1 },
      });
    if (path === "/subscription/disable") {
      stops++;
      throw Error("Provider timeout");
    }
    throw Error("Unexpected provider call");
  });
  vi.stubGlobal("fetch", transport);
  try {
    const admin = await account(db, randomUUID());
    const other = await account(db, randomUUID());
    const organizationId = admin.activeOrganizationId;
    if (!organizationId) throw Error("No workspace");
    const input = {
      tier: "starter",
      cadence: "monthly",
      requestKey: randomUUID(),
      expectedAmountMinor: 10000,
      recurring: true,
    };
    const create = (body: unknown) =>
      db.$transaction((tx) => requestCheckout(tx, admin, env, body));
    await expect(
      requestCheckout(
        db,
        admin,
        { ...env, PAYSTACK_TEST_PLANS: undefined },
        input,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      create({ ...input, planCode: "PLN_injected" }),
    ).rejects.toThrow();
    const run = () => reconcileCheckouts(db, env);
    const invalid = await create({ ...input, requestKey: randomUUID() });
    await run();
    expect(starts).toBe(0);
    expect(
      await db.testRenewal.findUniqueOrThrow({
        where: { checkoutId: invalid.id },
      }),
    ).toMatchObject({ state: "unstarted" });
    correctPrice = true;
    const [row, retry] = await Promise.all([create(input), create(input)]);
    expect(row).toEqual(retry);
    expect(row.renewal?.state).toBe("waiting");
    transport.mockRejectedValueOnce(Error("Plan lookup timeout"));
    await run();
    expect(starts).toBe(0);
    const retriable = await db.testCheckout.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(retriable.state).toBe("queued");
    await db.testCheckout.update({
      where: { id: row.id },
      data: { nextCheck: new Date(0) },
    });
    await expect(create({ ...input, recurring: false })).rejects.toMatchObject({
      code: "CHECKOUT_CONFLICT",
    });
    await expect(
      create({ ...input, requestKey: randomUUID() }),
    ).rejects.toMatchObject({ code: "RENEWAL_EXISTS" });
    await Promise.all([run(), run()]);
    expect(starts).toBe(1);
    const start = transport.mock.calls.find(([path]) =>
      path.endsWith("/initialize"),
    );
    expect(JSON.parse(String(start?.[1].body))).toMatchObject({
      plan: plan.plan_code,
      invoice_limit: 3,
      channels: ["card"],
    });
    const where = { checkoutId: row.id };
    const renewal = () => db.testRenewal.findUniqueOrThrow({ where });
    const check = async () => {
      await db.testCheckout.update({
        where: { id: row.id },
        data: { nextCheck: new Date(0) },
      });
      await run();
    };
    await check();
    expect(await renewal()).toMatchObject({
      state: "review",
      customerId: null,
    });
    const api = express.Router();
    registerWebhook(api, db, env);
    const app = express().use(api);
    const send = (event: string, data: object) => {
      const body = JSON.stringify({ event, data });
      return request(app)
        .post("/webhooks/paystack")
        .type("json")
        .set(
          "X-Paystack-Signature",
          createHmac("sha512", key).update(body).digest("hex"),
        )
        .send(body);
    };
    // Paystack may send subscription.create before charge.success. Recover
    // through the original verification even if the charge event never comes.
    const created = {
      id: 8831,
      domain: "test",
      subscription_code: subscriptionCode,
      customer: { id: customerId, email: row.reference + "@example.com" },
      amount: 10000,
      invoice_limit: 3,
      plan,
    };
    const checkout = () =>
      db.testCheckout.findUniqueOrThrow({ where: { id: row.id } });
    const before = await checkout();
    expect(before.nextCheck).toBeNull();
    for (const change of [
      { domain: "live" },
      { amount: 9900 },
      { currency: "USD" },
      { invoice_limit: 2 },
      { plan: { ...plan, amount: 1 } },
      { plan: { ...plan, currency: "USD" } },
      { plan: { ...plan, interval: "annually" } },
      { plan: { ...plan, plan_code: plans.professional_monthly } },
      { customer: { id: customerId, email: row.reference + "@other.test" } },
      { customer: { id: customerId, email: "other@example.com" } },
    ])
      await send("subscription.create", { ...created, ...change }).expect(200);
    expect(await db.testPaymentEvent.count({ where })).toBe(0);
    expect((await checkout()).nextCheck).toBeNull();
    await Promise.all([
      send("subscription.create", created).expect(200),
      send("subscription.create", created).expect(200),
    ]);
    expect(await checkout()).toMatchObject({
      state: "review",
      providerId: null,
      nextCheck: expect.any(Date),
      version: before.version + 1,
    });
    expect(await renewal()).toMatchObject({
      customerId: null,
      subscriptionCode: null,
    });
    correctPlan = true;
    await run();
    expect(await renewal()).toMatchObject({
      state: "review",
      customerId: String(customerId),
      subscriptionCode: null,
    });
    const refresh = async () => {
      await db.testRenewal.update({ where, data: { dueAt: new Date(0) } });
      await run();
    };
    correctCustomer = true;
    await refresh();
    expect(await renewal()).toMatchObject({
      state: "active",
      subscriptionCode,
      customerId: String(customerId),
    });
    const history = () => listInvoices(db, admin, env, {});
    const summary = async () => (await history()).items[0];
    const first = await summary();
    if (!first) throw Error("Missing pending invoice");
    const receipt = () =>
      db.$transaction((tx) => invoiceReceipt(tx, admin, env, first.id));
    expect(first.state).toBe("pending");
    expect(await listInvoices(db, other, env, {})).toEqual({
      items: [],
      next: null,
    });
    await expect(
      listInvoices(db, other, env, { after: first.id }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      listInvoices(db, admin, env, { organizationId }),
    ).rejects.toThrow();
    await expect(receipt()).rejects.toMatchObject({ status: 403 });
    const panel = await listCheckouts(db, admin, env);
    expect(panel.recurringEnabled).toBe(true);
    expect(panel.items[0]?.renewal?.nextPaymentAt).toBe(
      "2027-01-27T12:00:00.000Z",
    );
    for (const internal of [secret, subscriptionCode, plan.plan_code])
      expect(JSON.stringify(panel)).not.toContain(internal);
    expect(JSON.stringify(await renewal())).not.toContain(secret);
    const notify = (event: string, domain = "test") =>
      send(event, {
        domain,
        ...(event.startsWith("invoice.")
          ? { invoice_code: invoiceCode }
          : { id: transaction }),
        subscription: { subscription_code: subscriptionCode },
        subscription_code: subscriptionCode,
        status: "cancelled",
      });
    const version = (await renewal()).version;
    await send("subscription.create", created).expect(200);
    expect((await renewal()).version).toBe(version);
    await notify("invoice.payment_failed", "live").expect(200);
    expect(await db.testPaymentEvent.count({ where })).toBe(1);
    await notify("invoice.payment_failed").expect(200);
    await notify("invoice.payment_failed").expect(200);
    expect(await db.testPaymentEvent.count({ where })).toBe(2);
    expect((await renewal()).state).toBe("active");
    expect((await summary())?.state).toBe("pending");
    const countBilling = (billingState: "attention" | "paid") =>
      db.notice.count({
        where: {
          billingState,
          billingOrganizationId: organizationId,
          billingInvoiceId: first.id,
        },
      });
    expect(await countBilling("attention")).toBe(0);
    remote = "attention";
    invoiceStatus = "attention";
    await run();
    expect((await summary())?.state).toBe("attention");
    invoiceStatus = "pending";
    await refresh();
    expect((await summary())?.state).toBe("attention");
    expect((await renewal()).state).toBe("attention");
    expect(await countBilling("attention")).toBe(1);
    const stop = () =>
      db.$transaction((tx) => checkoutAction(tx, admin, env, row.id, "stop"));
    await expect(
      checkoutAction(db, other, env, row.id, "stop"),
    ).rejects.toMatchObject({ status: 403 });
    await stop();
    const org = { id: organizationId };
    await db.organization.update({
      where: org,
      data: { requireAdminMfa: true },
    });
    await run();
    await expect(history()).rejects.toMatchObject({
      code: "SECOND_FACTOR_REQUIRED",
    });
    expect(stops).toBe(0);
    expect((await renewal()).stopSessionId).toBeNull();
    await db.organization.update({
      where: org,
      data: { requireAdminMfa: false },
    });
    await Promise.all([stop(), stop()]);
    await Promise.all([run(), run()]);
    expect(stops).toBe(1);
    const disable = transport.mock.calls.find(([url]) =>
      url.endsWith("/disable"),
    );
    expect(JSON.parse(String(disable?.[1].body))).toEqual({
      code: subscriptionCode,
      token: secret,
    });
    expect((await renewal()).stopSentAt).not.toBeNull();
    await refresh();
    expect((await renewal()).state).toBe("attention");
    remote = "non-renewing";
    await refresh();
    await stop();
    expect(await renewal()).toMatchObject({
      state: "nonRenewing",
      stopSessionId: null,
      nextPaymentAt: null,
    });
    expect(stops).toBe(1);
    remote = "cancelled";
    await notify("subscription.disable").expect(200);
    await run();
    remote = "active";
    await notify("subscription.create").expect(200);
    await run();
    expect(await renewal()).toMatchObject({ state: "cancelled", dueAt: null });
    // An invoice notification can arrive after cancellation. It can wake the
    // worker but its claimed state is never applied directly.
    invoiceStatus = "success";
    delayed = true;
    await notify("invoice.update").expect(200);
    await notify("invoice.update").expect(200);
    await run();
    expect((await renewal()).state).toBe("cancelled");
    expect((await renewal()).dueAt).not.toBeNull();
    expect((await summary())?.state).toBe("attention");
    delayed = false;
    invoicePrice = 10500;
    await refresh();
    expect((await summary())?.state).toBe("attention");
    invoicePrice = 10000;
    await refresh();
    expect((await summary())?.state).toBe("unverified");
    await expect(receipt()).rejects.toMatchObject({ status: 403 });
    transactionPrice = 10000;
    await refresh();
    await refresh();
    expect(await receipt()).toMatchObject({
      state: "paid",
      amountMinor: 10000,
      id: first.id,
      reference: row.reference,
      paidAt: "2027-01-27T12:02:00.000Z",
    });
    expect((await history()).items).toHaveLength(1);
    expect(await countBilling("paid")).toBe(1);
    for (const hidden of [paymentId, invoiceCode, subscriptionCode, secret])
      expect(JSON.stringify(await history())).not.toContain(hidden);
    await expect(
      invoiceReceipt(db, other, env, first.id),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await db.auditEvent.count({
        where: { organizationId, action: "invoice.paid", targetId: first.id },
      }),
    ).toBe(1);
    paymentState = "reversed";
    await refresh();
    await expect(receipt()).rejects.toMatchObject({ status: 403 });
    paymentState = "success";
    await refresh();
    expect(await summary()).toMatchObject({
      id: first.id,
      state: "reversed",
      paidAt: null,
    });
    expect((await renewal()).state).toBe("cancelled");
    const original = await db.testInvoice.create({
      data: {
        organizationId,
        checkoutId: row.id,
        invoiceCode: "INV_" + randomUUID(),
        state: "paid",
        providerId: String(transaction),
        paidAt: new Date("2026-12-27T12:00:00.000Z"),
        periodStart: new Date("2026-12-27T12:00:00.000Z"),
        periodEnd: new Date(period.period_start),
      },
    });
    await expect(
      invoiceReceipt(db, admin, env, original.id),
    ).resolves.toMatchObject({ state: "paid" });
    checkoutState = "reversed";
    await check();
    await expect(
      invoiceReceipt(db, admin, env, original.id),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await db.testInvoice.findUniqueOrThrow({ where: { id: original.id } }),
    ).toMatchObject({ state: "reversed", paidAt: null });
    await db.testInvoice.createMany({
      data: Array.from({ length: 9 }, () => ({
        organizationId,
        checkoutId: row.id,
        invoiceCode: "INV_" + randomUUID(),
        state: "pending" as const,
        periodStart: new Date(period.period_start),
        periodEnd: new Date(period.period_end),
      })),
    });
    const page = await history();
    expect(page.items).toHaveLength(10);
    const more = await listInvoices(db, admin, env, { after: page.next });
    expect(more.next).toBeNull();
    expect(new Set([...page.items, ...more.items].map((i) => i.id)).size).toBe(
      11,
    );
    expect(
      (await db.organization.findUniqueOrThrow({ where: org })).planId,
    ).toBe("free");
  } finally {
    vi.unstubAllGlobals();
    await deps.close();
  }
}, 60000);
