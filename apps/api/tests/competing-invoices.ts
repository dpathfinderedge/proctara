import { randomInt, randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { Environment } from "../src/config.js";
import type { Actor } from "../src/identity/tenancy.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { requestCheckout } from "../src/billing/checkouts.js";
import { recordInvoices } from "../src/billing/test-invoices.js";

export async function competingInvoices(
  db: PrismaClient,
  settings: Environment,
  admins: Actor[],
) {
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
  const fixtures = await Promise.all(
    admins.map(async (admin) => {
      const checkout = await db.$transaction((tx) =>
        requestCheckout(tx, admin, env, {
          tier: "starter",
          cadence: "monthly",
          recurring: true,
          requestKey: randomUUID(),
          expectedAmountMinor: 10000,
        }),
      );
      await db.testCheckout.update({
        where: { id: checkout.id },
        data: {
          state: "confirmed",
          providerId: String(randomInt(3000000000, 4000000000)),
          nextCheck: null,
        },
      });
      const row = await db.testRenewal.findUniqueOrThrow({
        where: { checkoutId: checkout.id },
        include: { checkout: true },
      });
      const invoice = {
        invoiceCode: "INV_" + randomUUID(),
        periodStart: new Date(0),
        periodEnd: new Date(1000),
        state: "pending" as const,
        paidAt: null,
        providerId: null,
      };
      await db.$transaction((tx) => recordInvoices(tx, row, [invoice]));
      return { row, invoice, other: "INV_" + randomUUID() };
    }),
  );
  const providerId = String(randomInt(4000000000, 5000000000));
  const settle = () =>
    Promise.all(
      fixtures.map(({ row, invoice, other }) =>
        db.$transaction((tx) =>
          recordInvoices(tx, row, [
            { ...invoice, state: "paid", paidAt: new Date(100), providerId },
            {
              ...invoice,
              invoiceCode: other,
              state: "attention",
              periodStart: new Date(1000),
              periodEnd: new Date(2000),
            },
          ]),
        ),
      ),
    );
  await settle();
  await settle();
  const scope = { checkoutId: { in: fixtures.map((f) => f.row.checkoutId) } };
  const paid = await db.testInvoice.findMany({
    where: { ...scope, state: "paid" },
  });
  expect(paid).toHaveLength(1);
  expect(paid[0]?.providerId).toBe(providerId);
  expect(
    await db.testInvoice.count({
      where: { ...scope, state: "pending", providerId: null },
    }),
  ).toBe(1);
  expect(
    await db.testInvoice.count({ where: { ...scope, state: "attention" } }),
  ).toBe(2);
  expect(
    await db.auditEvent.count({
      where: {
        organizationId: { in: fixtures.map((f) => f.row.organizationId) },
        action: "invoice.paid",
      },
    }),
  ).toBe(1);
}
