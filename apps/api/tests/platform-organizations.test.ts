import { createHash, randomUUID } from "node:crypto";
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
  organizationProfile,
} from "../src/identity/platform-organizations.js";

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
          const marker = "Q_100% " + id;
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
                name: "Qa100x " + id,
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
          await expect(list({})).rejects.toMatchObject(denied);
          await expect(detail(org)).rejects.toMatchObject(denied);
          await tx.platformPrivilege.create({ data: { userId: id } });
          actor = await principal(tx, id);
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
          await tx.membership.create({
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
          await tx.organization.update({
            where: { id: org },
            data: { periodEnd: new Date(Date.now() - 1000) },
          });
          expect((await list({ q: org, state: "trial" })).total).toBe(0);
          expect(
            (await list({ q: org, tier: "free", state: "free" })).total,
          ).toBe(1);
          expect(await detail(org)).toMatchObject({
            state: "free",
            tier: "free",
            periodEnd: null,
          });
          await tx.platformPrivilege.delete({ where: { userId: id } });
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
