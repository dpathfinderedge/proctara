import { randomInt, randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import nodemailer from "nodemailer";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { billing } from "../src/billing/overview.js";
import {
  applyPaidPeriod,
  applyRenewalStatus,
} from "../src/billing/paid-periods.js";
import {
  dispatchSubscription,
  expireSubscription,
} from "../src/billing/subscriptions.js";
import { notices } from "../src/identity/notices.js";
import { deliverPending } from "../src/identity/mail.js";
import { principal, provision } from "../src/identity/tenancy.js";
import { checkPaymentHistory } from "./payment-history.js";

// Synthetic decisions exercise the internal commercial boundary. No provider
// credentials, payment network, published price or external mailbox is used.
test("paid history survives conflicting renewals, expiry, delayed failure and a period-end change", async () => {
  const env = readEnvironment();
  if (
    env.APP_ENV !== "test" ||
    env.MAIL_MODE !== "mailpit" ||
    !["localhost", "127.0.0.1"].includes(new URL(env.DATABASE_URL).hostname)
  )
    throw Error("Require isolated local test services");
  const deps = services(env);
  const { db } = deps;
  const send = vi
    .spyOn(nodemailer, "createTransport")
    .mockImplementation(() => {
      throw Error("Unexpected mail");
    });
  try {
    const account = async () => {
      const id = randomUUID();
      await db.user.create({
        data: {
          id,
          email: id + "@example.test",
          name: "Test admin",
          emailVerified: true,
        },
      });
      await db.session.create({
        data: {
          id,
          userId: id,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      await db.$transaction(async (tx) =>
        provision(tx, await principal(tx, id), "Period fixture", randomUUID()),
      );
      const actor = await principal(db, id);
      const organizationId = actor.activeOrganizationId;
      if (!organizationId) throw Error("Missing workspace");
      const latest = () =>
        db.subscriptionChange.findFirstOrThrow({
          where: { organizationId },
          orderBy: { id: "desc" },
        });
      return { organizationId, actor, latest, changeId: (await latest()).id };
    };
    const admin = await account();
    const other = await account();
    const { organizationId, latest } = admin;
    const overview = () => billing(db, admin.actor, env);
    const inbox = async () =>
      (await notices(db, admin.actor, {})).items.filter(
        (n) => n.target === "billing",
      );
    const price = async (cadence: "monthly" | "annual") =>
      db.planPrice.create({
        data: {
          plan: {
            create: {
              id: randomUUID(),
              memberLimit: cadence === "monthly" ? 25 : 8,
            },
          },
          cadence,
          amountMinor: 10000n,
          currency: "NGN",
          minorDigits: 2,
          effectiveAt: new Date(0),
        },
      });
    const monthly = await price("monthly");
    const annual = await price("annual");
    const id = () => String(randomInt(10000000000, 90000000000));
    const hour = 3600000;
    const end = new Date(Date.now() + hour);
    const start = new Date(end.getTime() - 30 * 24 * hour);
    const initial = {
      domain: "live",
      kind: "start",
      organizationId,
      changeId: admin.changeId,
      providerId: id(),
      priceId: monthly.id,
      amountMinor: 10000n,
      currency: "NGN",
      cadence: "monthly",
      periodStart: start,
      paidAt: start,
      periodEnd: end,
    } as const;
    await expect(
      applyPaidPeriod(db, { ...initial, amountMinor: 10001n }),
    ).resolves.toBe(false);
    await expect(
      applyPaidPeriod(db, { ...initial, cadence: "annual" }),
    ).resolves.toBe(false);
    await expect(
      applyPaidPeriod(db, { ...initial, changeId: other.changeId }),
    ).resolves.toBe(false);
    await expect(
      applyPaidPeriod(db, { ...initial, paidAt: end }),
    ).resolves.toBe(false);
    await expect(
      applyPaidPeriod(db, { ...initial, domain: "test" }),
    ).resolves.toBe(false);
    expect((await overview()).current.state).toBe("free");
    const activate = () => applyPaidPeriod(db, initial);
    expect((await Promise.all([activate(), activate()])).sort()).toEqual([
      false,
      true,
    ]);
    const active = await latest();
    const source = {
      domain: "live",
      organizationId,
      changeId: active.id,
    } as const;
    const fail = () => applyRenewalStatus(db, { ...source, kind: "failed" });
    expect(await fail()).toBe(false);
    expect((await overview()).current).toMatchObject({
      state: "active",
      limits: { members: 25 },
    });
    expect(
      await applyPaidPeriod(db, {
        ...initial,
        organizationId: other.organizationId,
        changeId: other.changeId,
      }),
    ).toBe(false);
    expect((await other.latest()).state).toBeNull();
    await expect(
      db.subscriptionPayment.create({
        data: {
          providerId: id(),
          organizationId: other.organizationId,
          changeId: active.id,
          periodStart: start,
          paidAt: start,
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      db.subscriptionPayment.update({
        where: { providerId: initial.providerId },
        data: { paidAt: new Date() },
      }),
    ).rejects.toThrow();

    // The worker expires the prior term before the provider reports failure.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(end.getTime() + 60 * hour);
    expect(await expireSubscription(db, organizationId)).toBe(true);
    const expired = await latest();
    expect((await Promise.all([fail(), fail()])).sort()).toEqual([false, true]);
    const grace = await latest();
    const deadline = new Date(end.getTime() + 72 * hour);
    expect(grace).toMatchObject({
      state: "pastDue",
      periodEnd: deadline,
      priceId: monthly.id,
    });
    const dispatch = () => dispatchSubscription(db, env, grace.id);
    const before = await db.mailDelivery.findMany({ select: { id: true } });
    await dispatchSubscription(db, env, expired.id);
    await Promise.all([dispatch(), dispatch()]);
    const queued = await db.mailDelivery.findMany({
      where: { id: { notIn: before.map((row) => row.id) } },
      select: { id: true },
    });
    expect(queued).toHaveLength(1);
    expect(await inbox()).toMatchObject([
      {
        message: expect.stringContaining(
          deadline.toISOString().slice(0, 16).replace("T", " "),
        ),
      },
    ]);
    expect(
      (await notices(db, other.actor, {})).items.filter(
        (n) => n.target === "billing",
      ),
    ).toEqual([]);
    vi.setSystemTime(deadline.getTime() - 1);
    expect((await overview()).current.state).toBe("pastDue");
    vi.setSystemTime(deadline);
    expect((await overview()).current.state).toBe("expired");
    expect(await inbox()).toEqual([]);
    expect(await fail()).toBe(false);
    const next = new Date(end.getTime() + 30 * 24 * hour);
    const renewal = {
      ...initial,
      ...source,
      kind: "renew",
      providerId: id(),
      periodStart: end,
      paidAt: deadline,
      periodEnd: next,
    } as const;
    expect(
      await applyPaidPeriod(db, {
        ...renewal,
        priceId: annual.id,
        cadence: "annual",
      }),
    ).toBe(false);
    const [renewed] = await Promise.all([
      applyPaidPeriod(db, renewal),
      expireSubscription(db, organizationId),
    ]);
    expect(renewed).toBe(true);
    expect(await fail()).toBe(false);
    expect((await overview()).current.state).toBe("active");
    // The alert is due and only 12 hours old. Recovery must suppress it
    // before the independent 24-hour delivery timeout applies.
    for (const message of queued) {
      await deliverPending(db, env, message.id);
      expect(
        await db.mailDelivery.findUnique({ where: { id: message.id } }),
      ).toBeNull();
    }
    expect(send).not.toHaveBeenCalled();
    const renewedChange = await latest();
    const stop = () =>
      applyRenewalStatus(db, {
        ...source,
        changeId: renewedChange.id,
        kind: "stopped",
      });
    expect(await stop()).toBe(true);
    expect(await stop()).toBe(false);
    expect((await overview()).current).toMatchObject({
      state: "cancelling",
      periodEnd: next.toISOString(),
    });
    const replacement = {
      ...renewal,
      kind: "replace",
      changeId: renewedChange.id,
      providerId: id(),
      priceId: annual.id,
      cadence: "annual",
      periodStart: next,
      paidAt: next,
      periodEnd: new Date(next.getTime() + 365 * 24 * hour),
    } as const;
    vi.setSystemTime(next.getTime() - 1);
    expect(await applyPaidPeriod(db, replacement)).toBe(false);
    vi.setSystemTime(next);
    expect(
      await applyRenewalStatus(db, {
        ...source,
        changeId: renewedChange.id,
        kind: "failed",
      }),
    ).toBe(false);
    expect(
      await applyPaidPeriod(db, {
        ...replacement,
        kind: "renew",
        priceId: monthly.id,
        cadence: "monthly",
      }),
    ).toBe(false);
    expect(await applyPaidPeriod(db, replacement)).toBe(true);
    expect(await applyPaidPeriod(db, replacement)).toBe(false);
    const view = await overview();
    expect(view.current).toMatchObject({
      state: "active",
      limits: { members: 8 },
      price: { cadence: "annual" },
    });
    expect(
      view.history
        .filter((c) => c.state === "active")
        .map((c) => c.price?.cadence),
    ).toEqual(["annual", "monthly", "monthly"]);
    expect(JSON.stringify(view)).not.toContain(replacement.providerId);
    expect(
      await db.subscriptionPayment.count({ where: { organizationId } }),
    ).toBe(3);
    expect(
      await db.auditEvent.count({
        where: { organizationId, action: "subscription.pastDue" },
      }),
    ).toBe(1);
    vi.useRealTimers();
    await checkPaymentHistory(db, admin.actor, other.actor);
  } finally {
    vi.useRealTimers();
    send.mockRestore();
    await deps.close();
  }
}, 60000);
