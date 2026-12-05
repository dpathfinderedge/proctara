import { randomUUID, randomBytes, createHash } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import {
  principal,
  provision,
  workspace,
  changeMember,
  issueInvitation,
  acceptInvitation,
} from "../src/identity/tenancy.js";
import {
  listMembers,
  memberDetails,
  removeMember,
} from "../src/identity/members.js";
import { memberQuery } from "@proctara/contracts";
test("member administration isolates tenants, paginates and preserves removed identities", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services.");
  const deps = services(env);
  const db = deps.db;
  async function account(name: string) {
    const id = randomUUID();
    await db.user.create({
      data: { id, name, email: id + "@example.test", emailVerified: true },
    });
    await db.session.create({
      data: {
        id,
        userId: id,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    return id;
  }
  try {
    const adminId = await account("Member Admin"),
      otherId = await account("Other Admin"),
      learnerId = await account("Find Me");
    const make = (id: string) =>
      db.$transaction(async (tx) =>
        provision(tx, await principal(tx, id), "Test training", randomUUID()),
      );
    const org = await make(adminId),
      other = await make(otherId);
    const admin = await principal(db, adminId),
      outsider = await principal(db, otherId);
    const own = await db.membership.findFirstOrThrow({
      where: { organizationId: org.id, userId: adminId },
    });
    const member = await db.membership.create({
      data: { userId: learnerId, organizationId: org.id, role: "learner" },
    });
    await db.membership.create({
      data: { userId: learnerId, organizationId: other.id, role: "learner" },
    });
    const learner = await principal(db, learnerId);
    await expect(
      db.$transaction((tx) => removeMember(tx, admin, own.id)),
    ).rejects.toMatchObject({ code: "LAST_ADMIN" });
    await expect(
      db.$transaction((tx) => memberDetails(tx, outsider, member.id)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      db.$transaction((tx) => removeMember(tx, outsider, member.id)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.session.update({
      where: { id: learnerId },
      data: { activeOrganizationId: org.id },
    });
    await expect(
      db.$transaction(async (tx) =>
        listMembers(tx, await principal(tx, learnerId), {}),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(memberQuery.safeParse({ role: "platform" }).success).toBe(false);
    const found = await db.$transaction((tx) =>
      listMembers(tx, admin, {
        q: "find me",
        status: "active",
        role: "learner",
      }),
    );
    expect(found.items.map((m) => m.id)).toEqual([member.id]);
    expect(found.roles).toEqual({ admin: 1, instructor: 0, learner: 1 });
    await db.$transaction((tx) =>
      changeMember(tx, admin, member.id, { role: "instructor" }),
    );
    await db.$transaction((tx) =>
      changeMember(tx, admin, member.id, { active: false }),
    );
    await expect(
      db.$transaction((tx) => workspace(tx, learner, org.id)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(
      (await db.$transaction((tx) => workspace(tx, learner, other.id))).role,
    ).toBe("learner");
    await db.$transaction((tx) =>
      changeMember(tx, admin, member.id, { active: true }),
    );
    await db.$transaction((tx) => removeMember(tx, admin, member.id));
    await db.$transaction((tx) => removeMember(tx, admin, member.id));
    expect(
      (await db.membership.findUniqueOrThrow({ where: { id: member.id } }))
        .removedAt,
    ).not.toBeNull();
    expect(
      await db.auditEvent.count({
        where: { targetId: member.id, action: "membership.removed" },
      }),
    ).toBe(1);
    await expect(
      db.$transaction((tx) =>
        changeMember(tx, admin, member.id, { active: true }),
      ),
    ).rejects.toMatchObject({ code: "MEMBER_REMOVED" });
    await expect(
      db.membership.update({
        where: { id: member.id },
        data: { active: true },
      }),
    ).rejects.toThrow();
    const invite = await db.$transaction((tx) =>
      issueInvitation(tx, env, admin, learner.user.email, "learner"),
    );
    const token = randomBytes(32).toString("base64url");
    await db.invitation.update({
      where: { id: invite.id },
      data: { digest: createHash("sha256").update(token).digest("hex") },
    });
    const limited = await db.plan.create({
      data: { id: "test-" + randomUUID(), memberLimit: 1 },
    });
    await db.organization.update({
      where: { id: org.id },
      data: { planId: limited.id },
    });
    await expect(
      db.$transaction((tx) => acceptInvitation(tx, learner, token)),
    ).rejects.toMatchObject({ code: "MEMBER_LIMIT" });
    await db.organization.update({
      where: { id: org.id },
      data: { planId: "free" },
    });
    await db.$transaction((tx) => acceptInvitation(tx, learner, token));
    expect(
      await db.membership.findUniqueOrThrow({ where: { id: member.id } }),
    ).toMatchObject({ active: true, removedAt: null, role: "learner" });
    const rows = Array.from({ length: 51 }, () => {
      const id = randomUUID();
      return {
        id,
        name: "Paging fixture",
        email: id + "@example.test",
        emailVerified: true,
      };
    });
    await db.user.createMany({ data: rows });
    await db.membership.createMany({
      data: rows.map((row) => ({
        userId: row.id,
        organizationId: org.id,
        role: "learner" as const,
      })),
    });
    const first = await db.$transaction((tx) =>
      listMembers(tx, admin, { q: "Paging fixture" }),
    );
    expect(first.items).toHaveLength(50);
    expect(first.total).toBe(51);
    if (!first.next) throw Error("Missing page cursor");
    const second = await db.$transaction((tx) =>
      listMembers(tx, admin, {
        q: "Paging fixture",
        after: first.next ?? undefined,
      }),
    );
    expect(second.items).toHaveLength(1);
    expect(first.items.some((item) => item.id === second.items[0]?.id)).toBe(
      false,
    );
  } finally {
    await deps.close();
  }
}, 30000);
