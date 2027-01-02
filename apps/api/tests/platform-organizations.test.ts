import { createHash, randomUUID, randomInt } from "node:crypto";
import { paymentDirectory } from "../src/billing/platform-payments.js";
import { checkUsage } from "./platform-usage.js";
import { checkSupport } from "./platform-support.js";
import { checkSettings } from "./platform-settings.js";
import {
  readPlatformSettings,
  reviseSettings,
} from "../src/identity/platform-settings.js";
import { checkPlatformAudit } from "./platform-audit.js";
import { readPlatformAudit } from "../src/identity/platform-audit.js";
import { investigate, lookupRecord } from "../src/identity/platform-support.js";
import { platformUsage } from "../src/identity/platform-usage.js";
import type { Actor, Tx } from "../src/identity/tenancy.js";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import {
  acceptInvitation,
  principal,
  workspace,
} from "../src/identity/tenancy.js";
import { changeOrganizationAccess } from "../src/identity/organization-access.js";
import {
  organizationDirectory,
  subscriptionDirectory,
  organizationProfile,
} from "../src/identity/platform-organizations.js";

async function checkBillingViews(
  tx: Tx,
  actor: Actor,
  org: string,
  membershipId: string,
  planId: string,
  marker: string,
) {
  const subscriptions = (query: unknown) =>
    subscriptionDirectory(tx, actor, query);
  const payments = (query: unknown) =>
    paymentDirectory(tx, actor, query, "test");
  for (const query of [
    { q: "a".repeat(101) },
    { page: "0" },
    { page: ["1", "2"] },
    { sort: "providerId" },
    { source: "unknown" },
    { source: "checkouts", state: "paid" },
    { state: "failed" },
  ]) {
    await expect(payments(query)).rejects.toThrow();
  }
  for (const environment of ["staging", "production"] as const) {
    for (const source of ["checkouts", "invoices"]) {
      await expect(
        paymentDirectory(tx, actor, { source }, environment),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    }
  }
  const price = await tx.planPrice.create({
    data: {
      planId,
      currency: "NGN",
      amountMinor: 12500n,
      minorDigits: 2,
      cadence: "monthly",
      effectiveAt: new Date(0),
    },
  });
  const periodStart = new Date(Date.UTC(2025, 0, 1));
  const periodEnd = new Date(Date.now() + 86400000);
  await tx.organization.update({
    where: { id: org },
    data: { subscriptionState: "active", planId, priceId: price.id, periodEnd },
  });
  await tx.planPrice.create({
    data: {
      planId,
      currency: "NGN",
      amountMinor: 25900n,
      minorDigits: 2,
      cadence: "monthly",
      effectiveAt: new Date(1000),
    },
  });
  const current = await subscriptions({ q: marker });
  expect(current.total).toBe(21);
  expect(current.items[0]).toMatchObject({
    id: org,
    state: "active",
    price: { amountMinor: "12500" },
  });
  expect((await subscriptions({ q: marker, page: "2" })).items).toHaveLength(1);
  await expect(subscriptions({ sort: "newest" })).rejects.toThrow();
  const changes = await tx.subscriptionChange.createManyAndReturn({
    data: Array.from({ length: 21 }, () => ({
      organizationId: org,
      planId,
      priceId: price.id,
      state: "active" as const,
      periodEnd,
    })),
    select: { id: true },
  });
  const prefix = String(randomInt(100000000, 999999999));
  await tx.subscriptionPayment.createMany({
    data: changes.map(({ id }, i) => ({
      organizationId: org,
      providerId: prefix + String(i),
      changeId: id,
      periodStart,
      paidAt: periodStart,
    })),
  });
  const first = await payments({ q: marker.toUpperCase() });
  const second = await payments({ q: org, page: "2" });
  expect(first.total).toBe(21);
  expect(first.items).toHaveLength(20);
  expect(second.items).toHaveLength(1);
  expect(
    new Set([...first.items, ...second.items].map((p) => p.transaction)).size,
  ).toBe(21);
  const record = first.items[0];
  if (record?.kind !== "settled") throw Error("Expected settled transaction");
  expect(record.price.amountMinor).toBe("12500");
  expect((await payments({ q: record.receiptId })).items).toEqual([record]);
  expect(
    await paymentDirectory(tx, actor, { q: record.transaction }, "production"),
  ).toMatchObject({ sandboxAvailable: false, items: [record] });
  const reference = "pt-test-" + randomUUID();
  const checkout = await tx.testCheckout.create({
    data: {
      membershipId,
      organizationId: org,
      sessionId: actor.id,
      requestKey: randomUUID(),
      reference,
      planId: "proposal-starter",
      tier: "starter",
      cadence: "monthly",
      currency: "NGN",
      amountMinor: 10000,
      state: "review",
      sealedCode: "private-code",
      expiresAt: periodEnd,
      nextCheck: null,
    },
  });
  await tx.testRenewal.create({
    data: {
      organizationId: org,
      checkoutId: checkout.id,
      planCode: "private-plan",
      customerId: "private-customer",
      state: "review",
    },
  });
  const invoice = await tx.testInvoice.create({
    data: {
      organizationId: org,
      checkoutId: checkout.id,
      invoiceCode: "INV_" + randomUUID(),
      state: "unverified",
      periodStart,
      periodEnd,
    },
  });
  const tests = await payments({
    source: "checkouts",
    state: "review",
    q: reference,
  });
  expect(tests).toMatchObject({
    total: 1,
    items: [
      {
        kind: "checkouts",
        state: "review",
        reference,
        nextCheck: null,
        renewal: "review",
      },
    ],
  });
  const invoices = await payments({
    source: "invoices",
    state: "unverified",
    q: reference,
  });
  expect(invoices).toMatchObject({
    total: 1,
    items: [
      {
        kind: "invoices",
        id: invoice.id,
        reference,
        transaction: null,
        paidAt: null,
      },
    ],
  });
  expect((await payments({ source: "invoices", q: invoice.id })).items).toEqual(
    invoices.items,
  );
  expect(
    (await payments({ source: "invoices", q: randomUUID() })).items,
  ).toEqual([]);
  expect((await payments({ q: reference })).total).toBe(0);
  await checkSupport(tx, actor, org, record.receiptId);
  await checkPlatformAudit(tx, actor, org, marker);
  const payload = JSON.stringify([tests, invoices, current, first]);
  expect(payload).not.toMatch(
    /private-|membershipId|sessionId|binding|invoiceCode|customerId|@example|contactEmail|sealedCode|requestKey|priceId/,
  );
  for (const value of [
    checkout.binding,
    checkout.requestKey,
    invoice.invoiceCode,
    membershipId,
    actor.id,
  ])
    expect(payload).not.toContain(value);
  for (const [action, targetId] of [
    ["platform.subscriptions.listed", "subscriptions"],
    ["platform.payments.listed", "settled"],
    ["platform.payments.listed", "checkouts"],
    ["platform.payments.listed", "invoices"],
  ] as const) {
    expect(
      await tx.auditEvent.count({
        where: {
          actorId: actor.user.id,
          organizationId: null,
          action,
          targetId,
        },
      }),
    ).toBeGreaterThan(0);
  }
}

test("operators can find organizations and inspect only effective terms and aggregate usage", async () => {
  const env = readEnvironment();
  if (
    env.APP_ENV !== "test" ||
    !["127.0.0.1", "localhost"].includes(new URL(env.DATABASE_URL).hostname)
  )
    throw Error("Require isolated test database");
  const deps = services(env);
  const rollback = new Error("Remove directory fixtures");
  try {
    await expect(
      deps.db.$transaction(
        async (tx) => {
          const id = randomUUID();
          const email = id + "@example.test";
          await tx.user.create({
            data: {
              id,
              name: "Operator",
              email,
              emailVerified: true,
              twoFactorEnabled: true,
            },
          });
          await tx.twoFactor.create({
            data: {
              id,
              userId: id,
              verified: true,
              secret: randomUUID(),
              backupCodes: randomUUID(),
            },
          });
          await tx.session.create({
            data: {
              id,
              userId: id,
              token: randomUUID(),
              expiresAt: new Date(Date.now() + 3600000),
            },
          });
          const suffix = randomUUID();
          const marker = "Q_100% " + suffix;
          const rows = Array.from({ length: 21 }, () => ({
            id: randomUUID(),
            name: marker,
            createdBy: id,
            registrationKey: randomUUID(),
          }));
          await tx.organization.createMany({
            data: [
              ...rows,
              {
                id: randomUUID(),
                name: "Qa100x " + suffix,
                createdBy: id,
                registrationKey: randomUUID(),
              },
            ],
          });
          const org = rows[0]?.id;
          if (!org) throw Error("Missing fixture");
          let actor = await principal(tx, id);
          const list = (query: unknown) =>
            organizationDirectory(tx, actor, query);
          const detail = (target: string) =>
            organizationProfile(tx, actor, target);
          const denied = { code: "ACCESS_DENIED" };
          const protectedLists = async (code: string) => {
            await expect(readPlatformSettings(tx, actor)).rejects.toMatchObject(
              { code },
            );
            await expect(reviseSettings(tx, actor, {})).rejects.toMatchObject({
              code,
            });
            await expect(
              readPlatformAudit(tx, actor, {}),
            ).rejects.toMatchObject({ code });
            await expect(
              investigate(tx, actor, org, "test"),
            ).rejects.toMatchObject({ code });
            await expect(
              lookupRecord(tx, actor, org, {}),
            ).rejects.toMatchObject({ code });
            await expect(platformUsage(tx, actor, {})).rejects.toMatchObject({
              code,
            });
            await expect(
              subscriptionDirectory(tx, actor, {}),
            ).rejects.toMatchObject({ code });
            await expect(
              paymentDirectory(tx, actor, {}, "test"),
            ).rejects.toMatchObject({ code });
          };
          await protectedLists(denied.code);
          await expect(list({})).rejects.toMatchObject(denied);
          await expect(detail(org)).rejects.toMatchObject(denied);
          await tx.platformPrivilege.create({ data: { userId: id } });
          actor = await principal(tx, id);
          await protectedLists("SECOND_FACTOR_REQUIRED");
          await expect(list({})).rejects.toMatchObject({
            code: "SECOND_FACTOR_REQUIRED",
          });
          await expect(detail(org)).rejects.toMatchObject({
            code: "SECOND_FACTOR_REQUIRED",
          });
          await tx.session.update({
            where: { id },
            data: { secondFactorVerified: true },
          });
          actor = await principal(tx, id);
          for (const query of [
            { page: "0" },
            { page: ["1", "2"] },
            { page: "1000000" },
            { tier: "admin" },
            { state: "expired" },
            { access: "disabled" },
            { q: "x".repeat(101) },
            { sort: "email" },
            { role: "admin" },
          ]) {
            await expect(list(query)).rejects.toThrow();
          }
          await expect(detail("bad-id")).rejects.toThrow();
          await expect(detail(randomUUID())).rejects.toMatchObject(denied);
          const q = marker.toLowerCase();
          const first = await list({ q });
          const second = await list({ q, page: "2" });
          expect(first.total).toBe(21);
          expect(first.items).toHaveLength(20);
          expect(second.items).toHaveLength(1);
          expect(
            [...first.items, ...second.items].map((item) => item.id),
          ).toEqual(rows.map((item) => item.id).sort());
          expect(await list({ q, page: "3" })).toEqual({
            items: [],
            total: 21,
          });
          const membership = await tx.membership.create({
            data: { organizationId: org, userId: id, role: "learner" },
          });
          const plan = await tx.plan.create({
            data: {
              id: randomUUID(),
              memberLimit: 7,
              storageLimitBytes: 9007199254740993n,
            },
          });
          await tx.organization.update({
            where: { id: org },
            data: {
              planId: plan.id,
              contactEmail: email,
              description: "private note",
              subscriptionState: "trial",
              periodEnd: new Date(Date.now() + 3600000),
            },
          });
          const match = await list({
            q: org.toUpperCase(),
            tier: "custom",
            state: "trial",
            sort: "newest",
          });
          expect(match).toMatchObject({
            total: 1,
            items: [{ id: org, tier: "custom", state: "trial" }],
          });
          const profile = await detail(org);
          expect(profile).toMatchObject({
            id: org,
            tier: "custom",
            state: "trial",
            usage: { learners: 1, members: 1, admins: 0, evidenceBytes: "0" },
            limits: { members: 7, storage: "9007199254740993" },
          });
          expect(JSON.stringify([match, profile])).not.toMatch(
            /private note|@example|registrationKey|createdBy|contactEmail|membershipId|planId|priceId/,
          );
          await checkUsage(tx, actor, org, membership.id, marker);
          await tx.organization.update({
            where: { id: org },
            data: { periodEnd: new Date(Date.now() - 1000) },
          });
          expect(
            (await platformUsage(tx, actor, { q: org, tier: "free" })).items[0],
          ).toMatchObject({ tier: "free", starts: 4 });
          expect((await list({ q: org, state: "trial" })).total).toBe(0);
          expect(await investigate(tx, actor, org, "test")).toMatchObject({
            tier: "free",
            state: "free",
            periodEnd: null,
            expiryDueSince: expect.any(String),
          });
          expect(
            (await list({ q: org, tier: "free", state: "free" })).total,
          ).toBe(1);
          expect(await detail(org)).toMatchObject({
            state: "free",
            tier: "free",
            periodEnd: null,
          });
          expect(
            await subscriptionDirectory(tx, actor, { q: org, state: "free" }),
          ).toMatchObject({
            total: 1,
            items: [{ id: org, price: null, periodEnd: null, tier: "free" }],
          });
          await checkBillingViews(
            tx,
            actor,
            org,
            membership.id,
            plan.id,
            marker,
          );
          await checkSettings(tx, actor);
          await tx.platformPrivilege.delete({ where: { userId: id } });
          await protectedLists(denied.code);
          await expect(list({})).rejects.toMatchObject(denied);
          await expect(detail(org)).rejects.toMatchObject(denied);
          const where = { actorId: id, organizationId: null };
          expect(
            await tx.auditEvent.count({
              where: {
                ...where,
                action: "platform.organization.viewed",
                targetId: org,
              },
            }),
          ).toBe(2);
          expect(
            await tx.auditEvent.count({
              where: {
                ...where,
                action: "platform.organizations.listed",
                targetId: "directory",
              },
            }),
          ).toBe(6);
          throw rollback;
        },
        { timeout: 30000 },
      ),
    ).rejects.toBe(rollback);
  } finally {
    await deps.close();
  }
}, 60000);

test("suspension is scoped, revision checked and preserves memberships and invitations", async () => {
  const env = readEnvironment();
  if (
    env.APP_ENV !== "test" ||
    !["127.0.0.1", "localhost"].includes(new URL(env.DATABASE_URL).hostname)
  )
    throw Error("Isolated test database required");
  const deps = services(env);
  const { db } = deps;
  const id = randomUUID();
  const where = { userId: id };
  try {
    const email = id + "@example.test";
    await db.user.create({
      data: {
        id,
        email,
        name: "Access fixture",
        emailVerified: true,
        twoFactorEnabled: true,
      },
    });
    await db.twoFactor.create({
      data: {
        id,
        userId: id,
        verified: true,
        secret: randomUUID(),
        backupCodes: randomUUID(),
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
    const create = () =>
      db.organization.create({
        data: {
          name: "Access fixture",
          createdBy: id,
          registrationKey: randomUUID(),
          members: { create: { userId: id, role: "admin" } },
        },
      });
    const org = await create();
    const other = await create();
    const token = randomUUID();
    const invite = await db.invitation.create({
      data: {
        organizationId: org.id,
        email,
        role: "learner",
        digest: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    const decision = {
      organizationId: org.id,
      access: "suspended",
      reason: "  Investigating an account issue  ",
      revision: 0,
      attempts: 0,
      members: 1,
      confirm: true,
      emergencyConfirmed: false,
    };
    let actor = await principal(db, id);
    const change = (body: unknown, target = org.id) =>
      db.$transaction((tx) =>
        changeOrganizationAccess(tx, actor, target, body),
      );
    const denied = { code: "ACCESS_DENIED" };
    await expect(change(decision)).rejects.toMatchObject(denied);
    await db.platformPrivilege.create({ data: where });
    actor = await principal(db, id);
    await expect(change(decision)).rejects.toMatchObject({
      code: "SECOND_FACTOR_REQUIRED",
    });
    await db.session.update({
      where: { id },
      data: { secondFactorVerified: true },
    });
    actor = await principal(db, id);
    await expect(change(decision, other.id)).rejects.toMatchObject(denied);
    for (const fields of [
      { reason: "   " },
      { reason: "x".repeat(501) },
      { confirm: false },
      { emergencyConfirmed: true },
      { actorId: id },
    ]) {
      await expect(change({ ...decision, ...fields })).rejects.toThrow();
    }
    const stale = { code: "ORGANIZATION_ACCESS_CHANGED" };
    await expect(change({ ...decision, members: 2 })).rejects.toMatchObject(
      stale,
    );
    const changes = await Promise.allSettled([
      change(decision),
      change(decision),
    ]);
    expect(changes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(changes.find((r) => r.status === "rejected")?.reason).toMatchObject(
      stale,
    );
    await expect(workspace(db, actor, org.id)).rejects.toMatchObject(denied);
    expect((await workspace(db, actor, other.id)).role).toBe("admin");
    await expect(
      db.$transaction((tx) => acceptInvitation(tx, actor, token)),
    ).rejects.toMatchObject({ code: "INVITATION_UNAVAILABLE" });
    expect(
      (await db.invitation.findUniqueOrThrow({ where: { id: invite.id } }))
        .closedAt,
    ).toBeNull();
    const page = await db.$transaction((tx) =>
      organizationDirectory(tx, actor, { q: org.id, access: "suspended" }),
    );
    expect(page.total).toBe(1);
    expect(JSON.stringify(page)).not.toContain("Investigating");
    await expect(
      change({ ...decision, access: "active" }),
    ).rejects.toMatchObject(stale);
    await change({
      ...decision,
      access: "active",
      revision: 1,
      reason: "Review completed",
    });
    const detail = await db.$transaction((tx) =>
      organizationProfile(tx, actor, org.id),
    );
    expect(detail).toMatchObject({
      access: "active",
      accessRevision: 2,
      accessHistory: [
        { access: "active", revision: 2 },
        { access: "suspended", revision: 1, reason: decision.reason.trim() },
      ],
    });
    expect((await workspace(db, actor, org.id)).role).toBe("admin");
    expect(
      await db.auditEvent.count({
        where: {
          organizationId: null,
          targetId: org.id,
          actorId: id,
          action: {
            in: [
              "platform.organization.suspended",
              "platform.organization.reactivated",
            ],
          },
        },
      }),
    ).toBe(2);
    await db.platformPrivilege.delete({ where });
    await expect(change({ ...decision, revision: 2 })).rejects.toMatchObject(
      denied,
    );
  } finally {
    await db.platformPrivilege.deleteMany({ where });
    await deps.close();
  }
}, 60000);
