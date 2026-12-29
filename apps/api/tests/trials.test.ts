import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import nodemailer from "nodemailer";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { startTrial } from "../src/billing/trials.js";
import { billing } from "../src/billing/overview.js";
import {
  dispatchSubscription,
  expireSubscription,
} from "../src/billing/subscriptions.js";
import { notices, readNotice } from "../src/identity/notices.js";
import { deliverPending } from "../src/identity/mail.js";
import {
  principal,
  provision,
  readWorkspace,
  type Actor,
} from "../src/identity/tenancy.js";

// Run after the other service files. The concurrent transactions need a
// committed Professional fixture, which would change the shared catalog.
test("only always-Free workspaces get one Professional trial, with scoped notices and no charge", async () => {
  const env = readEnvironment();
  if (
    env.APP_ENV !== "test" ||
    !["localhost", "127.0.0.1"].includes(new URL(env.DATABASE_URL).hostname) ||
    env.MAIL_MODE !== "mailpit"
  )
    throw Error("Trial fixtures require isolated local test services");
  const deps = services(env);
  const { db } = deps;
  const smtp = vi
    .spyOn(nodemailer, "createTransport")
    .mockImplementation(() => {
      throw Error("Unexpected mail");
    });
  const planId = "proposal-professional";
  let published = false;
  try {
    async function adminAccount() {
      const id = randomUUID();
      await db.user.create({
        data: {
          id,
          name: "Trial admin",
          email: id + "@example.test",
          emailVerified: true,
        },
      });
      await db.session.create({
        data: {
          id,
          userId: id,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      await db.$transaction(async (tx) =>
        provision(tx, await principal(tx, id), "Trial workspace", randomUUID()),
      );
      return principal(db, id);
    }
    const admin = await adminAccount();
    const outsider = await adminAccount();
    const organizationId = admin.activeOrganizationId;
    const otherId = outsider.activeOrganizationId;
    if (!organizationId || !otherId) throw Error("Workspace missing");
    const other = { ...outsider, activeOrganizationId: organizationId };
    const where = { id: organizationId };
    const input = { tier: "professional", days: 14, confirm: true };
    const activate = (actor: Actor, body: unknown = input) =>
      db.$transaction((tx) => startTrial(tx, actor, body));
    const unavailable = { code: "TRIAL_UNAVAILABLE" };
    const snapshot = () => billing(db, admin, env);
    expect((await snapshot()).trialOffer).toBeNull();
    await expect(activate(admin)).rejects.toMatchObject(unavailable);
    const release = await db.plan.updateMany({
      where: { id: planId, tier: "professional", proposed: true },
      data: { proposed: false },
    });
    published = release.count === 1;
    expect(published).toBe(true);
    expect((await snapshot()).trialOffer).toEqual({
      tier: "professional",
      days: 14,
    });
    for (const invalid of [
      { days: 15 },
      { confirm: false },
      { tier: "starter" },
      { organizationId: otherId },
    ]) {
      await expect(activate(admin, { ...input, ...invalid })).rejects.toThrow();
    }
    await expect(activate(other)).rejects.toMatchObject({ status: 403 });
    const member = await db.membership.create({
      data: { organizationId, userId: other.user.id, role: "instructor" },
    });
    await expect(activate(other)).rejects.toMatchObject({ status: 403 });
    await db.organization.update({ where, data: { requireAdminMfa: true } });
    await expect(activate(admin)).rejects.toMatchObject({
      code: "SECOND_FACTOR_REQUIRED",
    });
    await db.organization.update({ where, data: { requireAdminMfa: false } });
    await db.membership.update({
      where: { id: member.id },
      data: { role: "admin" },
    });
    const start = Date.now();
    const [one, two] = await Promise.all([activate(admin), activate(other)]);
    expect(two).toEqual(one);
    const duration = 14 * 86400000;
    expect(Date.parse(one.periodEnd) - start).toBeGreaterThanOrEqual(duration);
    expect(Date.parse(one.periodEnd) - Date.now()).toBeLessThanOrEqual(
      duration,
    );
    expect(await activate(admin)).toEqual(one);
    expect(await snapshot()).toMatchObject({
      current: {
        tier: "professional",
        state: "trial",
        periodEnd: one.periodEnd,
        price: null,
      },
      trialOffer: null,
    });
    expect(
      (await readWorkspace(db, admin, organizationId)).organization.plan
        .capabilities,
    ).toContain("cohortManagement");
    expect(
      await db.auditEvent.count({
        where: { organizationId, action: "subscription.trialStarted" },
      }),
    ).toBe(1);
    expect(await db.testCheckout.count({ where: { organizationId } })).toBe(0);
    const changes = await db.subscriptionChange.findMany({
      where: { organizationId, state: "trial" },
    });
    expect(changes).toHaveLength(1);
    const change = changes[0];
    if (!change) throw Error("Missing change");
    const dispatch = () => dispatchSubscription(db, env, change.id);
    const before = await db.mailDelivery.findMany({ select: { id: true } });
    await Promise.all([dispatch(), dispatch()]);
    const queued = await db.mailDelivery.findMany({
      where: { id: { notIn: before.map((row) => row.id) } },
      select: { id: true },
    });
    expect(queued).toHaveLength(2);
    const inbox = async (actor: Actor) =>
      (await notices(db, actor, {})).items.filter(
        (item) => item.target === "billing",
      );
    const received = await inbox(other);
    expect(received).toHaveLength(1);
    const notice = received[0];
    if (!notice) throw Error("Trial notice missing");
    expect(notice.message).toContain("Professional trial");
    expect(await inbox(outsider)).toEqual([]);
    await expect(readNotice(db, outsider, notice.id)).rejects.toMatchObject({
      status: 403,
    });
    await db.organization.update({ where, data: { requireAdminMfa: true } });
    expect(await inbox(other)).toEqual([]);
    await db.organization.update({ where, data: { requireAdminMfa: false } });
    await db.membership.update({
      where: { id: member.id },
      data: { role: "learner" },
    });
    expect(await inbox(other)).toEqual([]);
    await expect(activate(other)).rejects.toMatchObject({ status: 403 });
    // The other workspace's original change has no recipients, so this probes
    // the composite foreign key independently of recipient deduplication.
    const foreign = await db.subscriptionChange.findFirstOrThrow({
      where: { organizationId: otherId },
      select: { id: true },
    });
    await expect(
      db.notice.create({
        data: {
          userId: admin.user.id,
          message: "Cross-tenant",
          subscriptionOrganizationId: organizationId,
          subscriptionChangeId: foreign.id,
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    await db.organization.update({
      where,
      data: { periodEnd: new Date(Date.now() - 1000) },
    });
    expect((await snapshot()).current.tier).toBe("free");
    await expect(activate(admin)).rejects.toMatchObject(unavailable);
    expect(await inbox(admin)).toEqual([]);
    for (const row of queued) await deliverPending(db, env, row.id);
    expect(smtp).not.toHaveBeenCalled();
    expect(await expireSubscription(db, organizationId)).toBe(true);
    const expired = await db.subscriptionChange.findFirstOrThrow({
      where: { organizationId, state: "expired" },
    });
    await dispatchSubscription(db, env, expired.id);
    expect(await inbox(admin)).toMatchObject([
      { target: "billing", message: expect.stringContaining("moved to Free") },
    ]);
    expect(await inbox(other)).toEqual([]);
    expect((await snapshot()).trialOffer).toBeNull();
    await expect(activate(admin)).rejects.toMatchObject(unavailable);
    // An earlier non-Free assignment stays disqualifying beyond the ten visible changes.
    const manual = await db.plan.create({ data: { id: randomUUID() } });
    for (let i = 0; i < 6; i++) {
      await db.organization.update({
        where: { id: otherId },
        data: { planId: manual.id },
      });
      await db.organization.update({
        where: { id: otherId },
        data: { planId: "free" },
      });
    }
    await expect(activate(outsider)).rejects.toMatchObject(unavailable);
    expect((await billing(db, outsider, env)).trialOffer).toBeNull();
  } finally {
    smtp.mockRestore();
    try {
      if (published)
        await db.plan.update({
          where: { id: planId },
          data: { proposed: true },
        });
    } finally {
      await deps.close();
    }
  }
}, 60000);
