import { randomInt, randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import type { Environment } from "../src/config.js";
import type { Actor } from "../src/identity/tenancy.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import {
  checkoutAction,
  listCheckouts,
  requestCheckout,
} from "../src/billing/checkouts.js";
import { reconcileCheckouts } from "../src/billing/reconcile.js";

export async function checkSchedule(
  db: PrismaClient,
  settings: Environment,
  admin: Actor,
  outsider: Actor,
  mode: "success" | "timeout" | "logout" | "late" | "month-end",
) {
  const org = admin.activeOrganizationId;
  if (!org) throw Error("Missing organization");
  const env = {
    ...settings,
    PAYSTACK_TEST_SECRET_KEY: "sk_test_" + randomUUID(),
    PAYSTACK_TEST_AMOUNT_KOBO: 10000,
    PAYSTACK_TEST_PLANS: {
      starter_monthly: "PLN_monthly",
      starter_annual: "PLN_yearly",
      professional_monthly: "PLN_profmonth",
      professional_annual: "PLN_profyear",
    },
  };
  const request = (actor: Actor, data: unknown) =>
    db.$transaction((tx) => requestCheckout(tx, actor, env, data));
  const initial = {
    tier: "starter",
    cadence: "monthly",
    requestKey: randomUUID(),
    expectedAmountMinor: 10000,
    recurring: true,
  };
  const original = await request(admin, initial);
  const id = () => String(randomInt(10000000000, 90000000000));
  const customer = { id: id(), email: original.reference + "@example.com" };
  const oldCode = "SUB_" + randomUUID(),
    newCode = "SUB_" + randomUUID();
  const now = Date.now();
  const monthEnd = mode === "month-end";
  const delayed = mode === "late" || monthEnd;
  const year = new Date(now).getUTCFullYear() + 1;
  const end = monthEnd
    ? new Date(Date.UTC(year, 11, 29, 9, 39))
    : new Date(Math.floor(now / 60000) * 60000 + 3600000);
  const startsAt = end.toISOString();
  const invoice = {
    transaction: id(),
    domain: "test",
    invoice_code: "INV_" + randomUUID(),
    amount: 10000,
    status: "success",
    paid: true,
    period_start: new Date(now - 60000).toISOString(),
    period_end: new Date(end.getTime() - 1000).toISOString(),
  };
  await db.testCheckout.update({
    where: { id: original.id },
    data: {
      nextCheck: null,
      state: "confirmed",
      providerId: invoice.transaction,
    },
  });
  await db.testRenewal.update({
    where: { checkoutId: original.id },
    data: {
      state: "nonRenewing",
      customerId: customer.id,
      subscriptionCode: oldCode,
      invoices: {
        create: {
          invoiceCode: invoice.invoice_code,
          providerId: invoice.transaction,
          state: "paid",
          paidAt: new Date(now - 60000),
          periodStart: new Date(invoice.period_start),
          periodEnd: new Date(invoice.period_end),
        },
      },
    },
  });
  const replacement = { checkoutId: original.id, startsAt };
  const selection = {
    ...initial,
    requestKey: randomUUID(),
    tier: "professional",
    cadence: "annual",
    replacement,
  };
  const panel = () => listCheckouts(db, admin, env);
  expect((await panel()).items[0]?.canReplace).toBe(true);
  const conflict = { code: "RENEWAL_CHANGED" };
  await expect(request(outsider, selection)).rejects.toMatchObject(conflict);
  await expect(
    request(admin, { ...initial, requestKey: randomUUID(), replacement }),
  ).rejects.toMatchObject(conflict);
  await expect(
    request(admin, {
      ...selection,
      replacement: { ...replacement, startsAt: new Date(now).toISOString() },
    }),
  ).rejects.toMatchObject(conflict);
  const [first, replay] = await Promise.all([
    request(admin, selection),
    request(admin, selection),
  ]);
  expect(first.id).toBe(replay.id);
  expect(first).toMatchObject({ canOpen: false, startsAt, state: "queued" });
  await expect(
    request(admin, { ...selection, requestKey: randomUUID() }),
  ).rejects.toMatchObject(conflict);
  await expect(
    request(admin, { ...initial, requestKey: randomUUID() }),
  ).rejects.toMatchObject({ code: "RENEWAL_EXISTS" });
  const target = {
    plan_code: "PLN_profyear",
    amount: 10000,
    interval: "annually",
    currency: "NGN",
  };
  const prior = {
    domain: "test",
    customer,
    amount: 10000,
    id: id(),
    subscription_code: oldCode,
    status: "non-renewing",
    next_payment_date: startsAt,
    plan: { ...target, plan_code: "PLN_monthly", interval: "monthly" },
    authorization: {
      channel: "card",
      reusable: true,
      authorization_code: "AUTH_synthetic",
    },
    invoices_history: [invoice],
  };
  const futureId = id();
  const next = monthEnd
    ? new Date(Date.UTC(year + 1, 11, 28, 9, 39))
    : new Date(end.getTime() + 31536000000);
  const later = {
    ...invoice,
    customer: customer.id,
    subscription: futureId,
    transaction: id(),
    invoice_code: "INV_" + randomUUID(),
    period_start: monthEnd
      ? new Date(Date.UTC(year, 11, 28, 9, 39)).toISOString()
      : startsAt,
    period_end: new Date(next.getTime() - 1000).toISOString(),
  };
  const future = {
    ...prior,
    createdAt: new Date().toISOString(),
    id: futureId,
    subscription_code: newCode,
    plan: target,
    status: "active",
    invoices_history: [] as (typeof later)[],
    email_token: "test-token",
  };
  const posts: string[] = [];
  let sent = false;
  let visible = !delayed;
  let duplicate = false;
  let paymentCustomer = customer;
  let paymentTime = startsAt;
  vi.stubGlobal("fetch", async (address: string, options: RequestInit) => {
    const path = address.slice("https://api.paystack.co/".length);
    const reply = (data: unknown) => Response.json({ status: true, data });
    if (options.method === "POST") posts.push(path);
    if (path.startsWith("subscription?customer=" + customer.id + "&"))
      return reply(
        sent && visible
          ? [
              future,
              prior,
              ...(duplicate
                ? [{ ...future, subscription_code: "SUB_" + randomUUID() }]
                : []),
            ]
          : [prior],
      );
    if (path === "subscription/" + oldCode) return reply(prior);
    if (path === "subscription/" + newCode) return reply(future);
    if (path === "plan/PLN_profyear")
      return reply({
        ...target,
        domain: "test",
        name: "Proctara sandbox professional annual NGN 100 v1",
        invoice_limit: 3,
        send_invoices: false,
        send_sms: false,
      });
    if (path === "subscription" && options.method === "POST") {
      expect(JSON.parse(String(options.body))).toEqual({
        customer: customer.email,
        authorization: "AUTH_synthetic",
        plan: "PLN_profyear",
        start_date: startsAt,
      });
      sent = true;
      if (mode === "timeout" || delayed) throw Error("Response lost");
      return reply({ subscription_code: newCode });
    }
    if (path === "subscription/disable") {
      future.status = "non-renewing";
      return reply({});
    }
    if (path === "transaction/" + later.transaction)
      return reply({
        domain: "test",
        id: later.transaction,
        amount: 10000,
        currency: "NGN",
        status: "success",
        customer: paymentCustomer,
        plan: target,
        paid_at: paymentTime,
        reference: "renewal-test",
      });
    throw Error("Unexpected test transport");
  });
  const run = () => reconcileCheckouts(db, env);
  const where = { id: first.id };
  const read = () =>
    db.testCheckout.findUniqueOrThrow({ where, include: { renewal: true } });
  if (mode === "logout") await db.session.delete({ where: { id: admin.id } });
  await Promise.all([run(), run()]);
  if (mode === "logout") {
    expect(posts).toEqual([]);
    expect(await read()).toMatchObject({
      state: "cancelled",
      renewal: { state: "unstarted" },
    });
    return;
  }
  expect(posts).toEqual(["subscription"]);
  if (delayed) {
    // The provider took the first payment while the schedule was unlinked.
    // Its next payment date no longer identifies the original switch.
    const retry = async () => {
      await db.testCheckout.update({ where, data: { nextCheck: new Date() } });
      await run();
    };
    for (let i = 0; i < 5; i++) await retry();
    const pending = await read();
    expect(pending).toMatchObject({
      state: "review",
      nextCheck: new Date(end.getTime() + 60000),
    });
    visible = true;
    future.next_payment_date = next.toISOString();
    const actualCreation = future.createdAt;
    future.createdAt = new Date(now - 86400000).toISOString();
    future.invoices_history = [later];
    const unlinked = async () => {
      expect(await read()).toMatchObject({
        state: "review",
        renewal: { subscriptionCode: null },
      });
      expect(
        await db.testInvoice.count({ where: { checkoutId: first.id } }),
      ).toBe(0);
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(end.getTime() + 61000);
      await run();
      await unlinked();
      expect((await read()).nextCheck).toEqual(
        new Date(end.getTime() + 300000),
      );
      future.createdAt = actualCreation;
      duplicate = true;
      await retry();
      await unlinked();
      duplicate = false;
      future.invoices_history = [
        {
          ...later,
          period_start: new Date(end.getTime() + 1000).toISOString(),
        },
      ];
      await retry();
      await unlinked();
      future.invoices_history = [later];
      paymentCustomer = { ...customer, id: id() };
      await retry();
      await unlinked();
      paymentCustomer = customer;
      paymentTime = new Date(end.getTime() - 1000).toISOString();
      await retry();
      await unlinked();
      if (monthEnd) {
        paymentTime = new Date(end.getTime() + 389000).toISOString();
        vi.setSystemTime(end.getTime() + 300000);
        await run();
        await unlinked();
        expect((await read()).nextCheck).toEqual(
          new Date(end.getTime() + 900000),
        );
        vi.setSystemTime(end.getTime() + 900000);
        for (const invalid of [
          {
            period_start: new Date(
              Date.parse(later.period_start) - 1000,
            ).toISOString(),
          },
          { period_end: next.toISOString() },
          { subscription: id() },
          { customer: id() },
        ]) {
          future.invoices_history = [{ ...later, ...invalid }];
          await retry();
          await unlinked();
          expect((await read()).nextCheck).toBeNull();
        }
        future.invoices_history = [later];
      } else paymentTime = startsAt;
      await retry();
      expect(await read()).toMatchObject({
        state: "confirmed",
        renewal: {
          subscriptionCode: newCode,
          nextPaymentAt: next,
        },
      });
      expect(
        await db.testInvoice.count({
          where: { checkoutId: first.id, state: "paid" },
        }),
      ).toBe(1);
      const saved = await db.testInvoice.findFirstOrThrow({
        where: { checkoutId: first.id },
      });
      expect(saved.periodStart).toEqual(new Date(later.period_start));
      expect(saved.periodEnd).toEqual(new Date(later.period_end));
      expect(saved.paidAt).toEqual(new Date(paymentTime));
      const term = async () =>
        (await panel()).items.find((item) => item.id === first.id)?.renewal
          ?.period;
      expect(await term()).toMatchObject({
        state: "active",
        periodEnd: next.toISOString(),
      });
      vi.setSystemTime(end.getTime() - 1);
      expect(await term()).toBeNull();
      expect(posts).toEqual(["subscription"]);
    } finally {
      vi.useRealTimers();
      await db.testRenewal.updateMany({
        where: { organizationId: org },
        data: { dueAt: null },
      });
    }
    return;
  }
  if (mode === "timeout") {
    expect((await read()).state).toBe("review");
    await db.testCheckout.update({ where, data: { nextCheck: new Date() } });
    await run();
  }
  expect(await read()).toMatchObject({
    state: "pending",
    providerId: null,
    renewal: { subscriptionCode: newCode, state: "active", nextPaymentAt: end },
  });
  expect(posts).toEqual(["subscription"]);
  expect(JSON.stringify(await panel())).not.toContain("AUTH_");
  const action = (op: "verify" | "stop") =>
    db.$transaction((tx) => checkoutAction(tx, admin, env, first.id, op));
  await action("verify");
  expect((await read()).nextCheck).toBeNull();
  if (mode === "success") {
    await action("stop");
    await run();
    expect(posts).toEqual(["subscription", "subscription/disable"]);
    expect(await read()).toMatchObject({
      state: "cancelled",
      renewal: { state: "nonRenewing" },
    });
  } else {
    future.invoices_history = [{ ...later, paid: false, status: "failed" }];
    await db.testRenewal.update({
      where: { checkoutId: first.id },
      data: { dueAt: new Date() },
    });
    await run();
    expect((await read()).state).toBe("failed");
    future.invoices_history = [later];
    await db.testRenewal.update({
      where: { checkoutId: first.id },
      data: { dueAt: new Date() },
    });
    await run();
    expect((await read()).state).toBe("confirmed");
    expect(
      await db.testInvoice.count({
        where: { organizationId: org, checkoutId: first.id, state: "paid" },
      }),
    ).toBe(1);
  }
  expect(
    (await db.organization.findUniqueOrThrow({ where: { id: org } })).planId,
  ).toBe("free");
  await db.testRenewal.updateMany({
    where: { organizationId: org },
    data: { dueAt: null },
  });
}
