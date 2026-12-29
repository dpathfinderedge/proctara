import { randomInt, randomUUID } from "node:crypto";
import { expect, vi } from "vitest";
import {
  checkoutAction,
  listCheckouts,
  requestCheckout,
  sealCode,
} from "../src/billing/checkouts.js";
import { reconcileCheckouts } from "../src/billing/reconcile.js";
import {
  blockingRenewal,
  renewalPeriod,
} from "../src/billing/renewal-period.js";
import type { Environment } from "../src/config.js";
import type { Actor } from "../src/identity/tenancy.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";

export async function checkReplacement(
  db: PrismaClient,
  settings: Environment,
  admin: Actor,
  outsider: Actor,
) {
  const organizationId = admin.activeOrganizationId;
  if (!organizationId) throw Error("No workspace");
  const env = {
    ...settings,
    PAYSTACK_TEST_SECRET_KEY: "sk_test_" + randomUUID(),
    PAYSTACK_TEST_AMOUNT_KOBO: 10000,
    PAYSTACK_TEST_PLANS: {
      starter_monthly: "PLN_monthly",
      starter_annual: "PLN_annual",
      professional_monthly: "PLN_promonth",
      professional_annual: "PLN_proyear",
    },
  };
  const input = {
    requestKey: randomUUID(),
    tier: "starter",
    cadence: "monthly",
    recurring: true,
    expectedAmountMinor: 10000,
  };
  const request = (body: unknown) =>
    db.$transaction((tx) => requestCheckout(tx, admin, env, body));
  const switchTo = (requestKey: string = randomUUID()) =>
    request({ ...input, requestKey, tier: "professional", cadence: "annual" });
  const original = await request(input);
  const prior = { checkoutId: original.id };
  const providerId = String(randomInt(5000000000, 6000000000));
  await db.testCheckout.update({
    where: { id: original.id },
    data: { nextCheck: null, state: "confirmed", providerId },
  });
  await db.testRenewal.update({
    where: prior,
    data: {
      state: "nonRenewing",
      subscriptionCode: "SUB_" + randomUUID(),
      customerId: providerId,
    },
  });
  const panel = () => listCheckouts(db, admin, env);
  const conflict = { code: "RENEWAL_EXISTS" };
  // A confirmed stop without the invoice dates is not permission to charge again.
  await expect(switchTo()).rejects.toMatchObject(conflict);
  const end = new Date(Math.floor(Date.now() / 60000) * 60000 + 3600000);
  const invoice = await db.testInvoice.create({
    data: {
      ...prior,
      organizationId,
      invoiceCode: "INV_" + randomUUID(),
      state: "paid",
      providerId,
      periodStart: new Date(Date.now() - 86400000),
      periodEnd: new Date(end.getTime() - 1000),
      paidAt: new Date(Date.now() - 86400000),
    },
  });
  const at = (time: Date) =>
    db.testRenewal.findFirst({ where: { ...prior, ...blockingRenewal(time) } });
  const last = new Date(end.getTime() - 1);
  expect(await at(last)).not.toBeNull();
  expect(await at(end)).toBeNull();
  expect(renewalPeriod("nonRenewing", [invoice], last)).toEqual({
    state: "cancelling",
    periodEnd: end,
  });
  expect(renewalPeriod("completed", [invoice], end)).toEqual({
    state: "expired",
    periodEnd: null,
  });
  for (const state of ["cancelled", "completed", "nonRenewing"] as const) {
    await db.testRenewal.update({ where: prior, data: { state } });
    await expect(switchTo()).rejects.toMatchObject(conflict);
  }
  expect(await panel()).toMatchObject({
    recurringBlocked: true,
    items: [
      {
        id: original.id,
        renewal: {
          period: { state: "cancelling", periodEnd: end.toISOString() },
        },
      },
    ],
  });
  expect((await request(input)).id).toBe(original.id);
  expect((await listCheckouts(db, outsider, env)).recurringBlocked).toBe(false);
  const oneTime = await request({
    ...input,
    requestKey: randomUUID(),
    recurring: false,
  });
  await db.testCheckout.update({
    where: { id: oneTime.id },
    data: { state: "cancelled", nextCheck: null },
  });
  await db.testInvoice.update({
    where: { id: invoice.id },
    data: { periodEnd: new Date(Date.now() - 2000) },
  });
  expect((await panel()).recurringBlocked).toBe(false);
  const race = await Promise.allSettled([switchTo(), switchTo()]);
  expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(race).toContainEqual(
    expect.objectContaining({
      status: "rejected",
      reason: expect.objectContaining(conflict),
    }),
  );
  const next = race.find((r) => r.status === "fulfilled")?.value;
  if (!next) throw Error("Replacement missing");
  const where = { id: next.id };
  // A late settlement may become visible after admission. Neither a prepared
  // link nor the worker should initiate a second payment after that point.
  await db.testInvoice.create({
    data: {
      ...prior,
      organizationId,
      invoiceCode: "INV_" + randomUUID(),
      state: "paid",
      providerId: String(randomInt(6000000000, 7000000000)),
      periodStart: new Date(Date.now() - 1000),
      periodEnd: end,
      paidAt: new Date(),
    },
  });
  await db.testCheckout.update({
    where,
    data: {
      state: "pending",
      sealedCode: sealCode(env, next.reference, "only-for-tests"),
    },
  });
  expect((await panel()).items.find((row) => row.id === next.id)?.canOpen).toBe(
    false,
  );
  const prepared = await db.testCheckout.findUniqueOrThrow({ where });
  expect((await switchTo(prepared.requestKey)).canOpen).toBe(false);
  await expect(
    db.$transaction((tx) => checkoutAction(tx, admin, env, next.id, "open")),
  ).rejects.toMatchObject(conflict);
  await db.testCheckout.update({
    where,
    data: { state: "queued", sealedCode: null },
  });
  const transport = vi.fn(async () => {
    throw Error("Unexpected provider call");
  });
  vi.stubGlobal("fetch", transport);
  await reconcileCheckouts(db, env);
  expect(transport).not.toHaveBeenCalled();
  expect(await db.testCheckout.findUniqueOrThrow({ where })).toMatchObject({
    state: "cancelled",
    nextCheck: null,
  });
  expect(
    (await db.organization.findUniqueOrThrow({ where: { id: organizationId } }))
      .planId,
  ).toBe("free");
}
