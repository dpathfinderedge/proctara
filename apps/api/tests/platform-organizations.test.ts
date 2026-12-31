import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal } from "../src/identity/tenancy.js";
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
