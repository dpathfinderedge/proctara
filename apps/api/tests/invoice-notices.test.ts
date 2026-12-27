import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision } from "../src/identity/tenancy.js";
import { notices, noticeCount, readNotice } from "../src/identity/notices.js";
import { noticeSubscription } from "../src/assignments/live.js";
import { requestCheckout } from "../src/billing/checkouts.js";
import { recordInvoices } from "../src/billing/test-invoices.js";
import { dispatchInvoiceNotices } from "../src/billing/invoice-notices.js";
import { billingRecipient } from "../src/billing/invoice-notice-policy.js";
import type { InvoiceUpdate } from "../src/billing/paystack-invoices.js";

test("invoice notifications follow verified states, admin scope and delivery eligibility", async () => {
  const settings = readEnvironment();
  if (settings.APP_ENV !== "test") throw Error("Use isolated test services");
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
  const deps = services(env);
  const { db } = deps;
  try {
    const userId = randomUUID();
    const email = userId + "@example.test";
    await db.user.create({
      data: {
        id: userId,
        name: "Notice admin",
        email,
        emailVerified: true,
        optionalNotices: false,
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
    const { id: organizationId } = await db.$transaction(async (tx) =>
      provision(tx, await principal(tx, userId), "Notice test", randomUUID()),
    );
    const admin = await principal(db, userId);
    const feed = () =>
      noticeSubscription(db, userId, {
        feed: "notices",
        organizationId,
        userId,
      });
    const baseline = await feed();
    const baseCount = (await noticeCount(db, admin)).unread;
    const start = await db.$transaction((tx) =>
      requestCheckout(tx, admin, env, {
        requestKey: randomUUID(),
        tier: "starter",
        cadence: "monthly",
        recurring: true,
        expectedAmountMinor: 10000,
      }),
    );
    const where = { checkoutId: start.id };
    const initial = String(BigInt("0x" + randomUUID().slice(0, 8)) + 1n);
    await db.testCheckout.update({
      where: { id: start.id },
      data: { providerId: initial, state: "confirmed", nextCheck: null },
    });
    const renewal = await db.testRenewal.update({
      where,
      data: {
        state: "active",
        subscriptionCode: "SUB_" + randomUUID(),
        customerId: "51",
      },
      include: { checkout: true },
    });
    const invoiceCode = "INV_" + randomUUID();
    const update: InvoiceUpdate = {
      invoiceCode,
      periodStart: new Date(Date.now() + 86400000),
      periodEnd: new Date(Date.now() + 30 * 86400000),
      providerId: null,
      paidAt: null,
      state: "pending",
    };
    const apply = (item: InvoiceUpdate) =>
      db.$transaction((tx) => recordInvoices(tx, renewal, [item]));
    const dispatch = () => dispatchInvoiceNotices(db, env);
    await apply({
      ...update,
      invoiceCode: "INV_" + randomUUID(),
      state: "paid",
      providerId: initial,
      paidAt: new Date(),
    });
    await apply({
      ...update,
      invoiceCode: "INV_" + randomUUID(),
      state: "unverified",
    });
    expect(
      await db.testInvoiceDispatch.count({ where: { organizationId } }),
    ).toBe(0);
    await apply(update);
    const invoice = await db.testInvoice.findUniqueOrThrow({
      where: { invoiceCode },
    });
    const scope = {
      billingInvoiceId: invoice.id,
      billingOrganizationId: organizationId,
    };
    const memberId = renewal.checkout.membershipId;
    const inactive = randomUUID(),
      learner = randomUUID();
    const users = Array.from({ length: 25 }, () => randomUUID());
    const ids = [...users, inactive, learner];
    await db.user.createMany({
      data: ids.map((id) => ({
        id,
        name: "Notification test",
        email: id + "@example.test",
        emailVerified: true,
      })),
    });
    await db.membership.createMany({
      data: ids.map((id) => ({
        userId: id,
        organizationId,
        active: id !== inactive,
        role: id === learner ? ("learner" as const) : ("admin" as const),
      })),
    });
    await Promise.all([dispatch(), dispatch()]);
    await dispatch();
    await dispatch();
    expect(await db.notice.count({ where: scope })).toBe(26);
    expect(
      await db.notice.count({
        where: { ...scope, userId: { in: [learner, inactive] } },
      }),
    ).toBe(0);
    const list = async () =>
      (await notices(db, admin, {})).items.filter(
        (n) => n.target === "billing",
      );
    const [pending] = await list();
    if (!pending) throw Error("Missing renewal notice");
    expect(pending.message).toContain("sandbox renewal is scheduled");
    expect((await noticeCount(db, admin)).unread).toBe(baseCount + 1);
    expect((await feed()).version).not.toBe(baseline.version);
    expect(
      (
        await notices(db, { ...admin, activeOrganizationId: randomUUID() }, {})
      ).items.some((n) => n.target),
    ).toBe(false);
    const eligible = (noticeId: string, address = email) =>
      db.notice.findFirst({
        where: billingRecipient(
          { memberId, organizationId, noticeId },
          address,
        ),
      });
    expect(await eligible(pending.id)).not.toBeNull();
    expect(await eligible(pending.id, "other@example.test")).toBeNull();
    await db.testRenewal.update({ where, data: { stopSessionId: userId } });
    expect(await list()).toHaveLength(0);
    expect(await eligible(pending.id)).toBeNull();
    await db.testRenewal.update({ where, data: { stopSessionId: null } });
    await db.organization.update({
      where: { id: organizationId },
      data: { requireAdminMfa: true },
    });
    expect(await list()).toHaveLength(0);
    await db.organization.update({
      where: { id: organizationId },
      data: { requireAdminMfa: false },
    });
    const attention = { ...update, state: "attention" as const };
    await apply(attention);
    expect(await eligible(pending.id)).toBeNull();
    await dispatch();
    await dispatch();
    await apply(attention);
    await dispatch();
    const [failure] = await list();
    if (!failure) throw Error("Missing payment failure alert");
    expect(failure.message).toContain("needs attention");
    await readNotice(db, admin, failure.id);
    expect((await noticeCount(db, admin)).unread).toBe(baseCount);
    await db.membership.update({
      where: { id: memberId },
      data: { role: "instructor" },
    });
    expect(await eligible(failure.id)).toBeNull();
    expect(await list()).toHaveLength(0);
    expect((await feed()).version).toBe(baseline.version);
    await expect(readNotice(db, admin, failure.id)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      notices(db, admin, { after: failure.id }),
    ).rejects.toMatchObject({ status: 403 });
    await db.membership.update({
      where: { id: memberId },
      data: { role: "admin" },
    });
    await db.membership.updateMany({
      where: { userId: { in: users }, organizationId },
      data: { active: false },
    });
    const paid = {
      ...update,
      state: "paid" as const,
      providerId: String(BigInt(initial) + 1n),
      paidAt: new Date(),
    };
    await apply(paid);
    await apply(paid);
    await dispatch();
    expect(await eligible(failure.id)).toBeNull();
    const [success] = await list();
    if (!success) throw Error("Missing payment confirmation");
    expect(success.message).toContain("test receipt");
    expect(
      await db.notice.count({ where: { ...scope, billingState: "paid" } }),
    ).toBe(1);
    expect(await eligible(success.id)).not.toBeNull();
    await apply({ ...paid, state: "reversed", paidAt: null });
    expect(await eligible(success.id)).toBeNull();
    expect(await list()).toHaveLength(0);
    await apply({ ...update, invoiceCode: "INV_" + randomUUID() });
    await db.testRenewal.update({ where, data: { state: "nonRenewing" } });
    await dispatch();
    expect(
      await db.notice.count({
        where: { billingOrganizationId: organizationId, userId },
      }),
    ).toBe(3);
    expect(
      await db.testInvoiceDispatch.count({
        where: { organizationId, dueAt: { not: null } },
      }),
    ).toBe(0);
  } finally {
    await deps.close();
  }
}, 60000);
