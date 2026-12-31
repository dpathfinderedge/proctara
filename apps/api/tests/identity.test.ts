import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import {
  grantFirstOperator,
  operatorOverview,
} from "../src/identity/platform.js";
import { includedCapabilities } from "../src/identity/entitlements.js";
import {
  principal,
  requirePlatform,
  workspace,
  provision,
  changeMember,
  acceptInvitation,
  issueInvitation,
} from "../src/identity/tenancy.js";
import { createHash, randomBytes } from "node:crypto";
test("verified identities, tenant selection, single-use admission, current roles and last administrator", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services.");
  const deps = services(env);
  const db = deps.db;
  async function identity() {
    const id = randomUUID();
    await db.user.create({
      data: {
        id,
        name: "Test member",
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
    return id;
  }
  try {
    const owner = await identity(),
      other = await identity();
    const key = randomUUID();
    const create = () =>
      db.$transaction(async (tx) =>
        provision(tx, await principal(tx, owner), "Training organization", key),
      );
    const orgs = await Promise.all([create(), create()]);
    expect(orgs[0].id).toBe(orgs[1].id);
    const org = orgs[0].id;
    await expect(
      db.$transaction(async (tx) =>
        workspace(tx, await principal(tx, other), org),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const actor = await principal(db, owner);
    const member = await db.membership.findFirstOrThrow({
      where: { userId: owner, organizationId: org },
    });
    await expect(
      db.$transaction((tx) =>
        changeMember(tx, actor, member.id, { role: "learner" }),
      ),
    ).rejects.toMatchObject({ code: "LAST_ADMIN" });
    const recipient = await principal(db, other);
    const issuance = await db.$transaction((tx) =>
      issueInvitation(tx, env, actor, recipient.user.email, "instructor"),
    );
    const token = randomBytes(32).toString("base64url");
    await db.invitation.update({
      where: { id: issuance.id },
      data: { digest: createHash("sha256").update(token).digest("hex") },
    });
    await db.invitation.update({
      where: { id: issuance.id },
      data: { expiresAt: new Date(0) },
    });
    await expect(
      db.$transaction((tx) => acceptInvitation(tx, recipient, token)),
    ).rejects.toMatchObject({ code: "INVITATION_UNAVAILABLE" });
    const renewed = await db.$transaction((tx) =>
      issueInvitation(
        tx,
        env,
        actor,
        recipient.user.email,
        "instructor",
        issuance.id,
      ),
    );
    await expect(
      db.$transaction((tx) => acceptInvitation(tx, recipient, token)),
    ).rejects.toMatchObject({ code: "INVITATION_UNAVAILABLE" });
    const acceptedToken = randomBytes(32).toString("base64url");
    await db.invitation.update({
      where: { id: renewed.id },
      data: {
        digest: createHash("sha256").update(acceptedToken).digest("hex"),
      },
    });
    await expect(
      db.$transaction((tx) => acceptInvitation(tx, actor, acceptedToken)),
    ).rejects.toMatchObject({ code: "INVITATION_UNAVAILABLE" });
    const limited = await db.plan.create({
      data: {
        id: "test-" + randomUUID(),
        memberLimit: 1,
        capabilities: ["cohortManagement"],
      },
    });
    expect(includedCapabilities(limited)).toEqual(["cohortManagement"]);
    expect(
      includedCapabilities(
        await db.plan.findUniqueOrThrow({ where: { id: "free" } }),
      ),
    ).toEqual([]);
    await db.organization.update({
      where: { id: org },
      data: { planId: limited.id },
    });
    await expect(
      db.$transaction((tx) => acceptInvitation(tx, recipient, acceptedToken)),
    ).rejects.toMatchObject({ code: "MEMBER_LIMIT" });
    expect(
      (await db.invitation.findUniqueOrThrow({ where: { id: renewed.id } }))
        .closedAt,
    ).toBeNull();
    await db.organization.update({
      where: { id: org },
      data: { planId: "free" },
    });
    const attempts = await Promise.allSettled(
      [1, 2].map(() =>
        db.$transaction((tx) => acceptInvitation(tx, recipient, acceptedToken)),
      ),
    );
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    const admitted = await db.$transaction((tx) =>
      workspace(tx, recipient, org),
    );
    expect(admitted.role).toBe("instructor");
    await expect(
      db.$transaction((tx) => workspace(tx, recipient, org, true)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.$transaction((tx) =>
      changeMember(tx, actor, admitted.id, { active: false }),
    );
    await expect(
      db.$transaction((tx) => workspace(tx, recipient, org)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.organization.update({
      where: { id: org },
      data: { requireAdminMfa: true },
    });
    await expect(
      db.$transaction((tx) => workspace(tx, actor, org)),
    ).rejects.toMatchObject({ code: "SECOND_FACTOR_REQUIRED" });
    expect(() => requirePlatform(actor)).toThrow(
      expect.objectContaining({ code: "ACCESS_DENIED" }),
    );
    await expect(operatorOverview(db, actor)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await db.user.update({
      where: { id: owner },
      data: { twoFactorEnabled: true },
    });
    const email = actor.user.email.toUpperCase();
    await db.twoFactor.create({
      data: {
        id: owner,
        userId: owner,
        secret: randomUUID(),
        backupCodes: randomUUID(),
      },
    });
    await expect(
      db.$transaction((tx) => grantFirstOperator(tx, email)),
    ).rejects.toThrow("enrolled");
    await db.twoFactor.update({
      where: { id: owner },
      data: { verified: true },
    });
    // Roll back the first-operator exercise so a rerun uses the same empty baseline.
    const rollback = new Error("end of bootstrap exercise");
    await expect(
      db.$transaction(async (tx) => {
        await grantFirstOperator(tx, email);
        expect(await tx.session.count({ where: { userId: owner } })).toBe(0);
        expect(
          await tx.auditEvent.count({
            where: { action: "platform.bootstrap", targetId: owner },
          }),
        ).toBe(1);
        await tx.platformPrivilege.delete({ where: { userId: owner } });
        await expect(grantFirstOperator(tx, email)).rejects.toThrow(
          "already completed",
        );
        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(
      await db.platformPrivilege.findUnique({ where: { userId: owner } }),
    ).toBeNull();
    await db.platformPrivilege.create({ data: { userId: owner } });
    const enrolled = await principal(db, owner);
    expect(() => requirePlatform(enrolled)).toThrow(
      expect.objectContaining({ code: "SECOND_FACTOR_REQUIRED" }),
    );
    await db.session.update({
      where: { id: owner },
      data: { secondFactorVerified: true },
    });
    const verified = await principal(db, owner);
    expect(() => requirePlatform(verified)).not.toThrow();
    const overview = () =>
      db.$transaction((tx) => operatorOverview(tx, verified));
    const snapshot = await overview();
    expect(snapshot.organizations).toBeGreaterThan(0);
    expect(
      snapshot.free +
        snapshot.active +
        snapshot.cancelling +
        snapshot.manual +
        snapshot.pastDue +
        snapshot.trials,
    ).toBe(snapshot.organizations);
    expect(JSON.stringify(snapshot)).not.toContain(owner);
    expect(
      await db.auditEvent.count({
        where: {
          actorId: owner,
          organizationId: null,
          action: "platform.overview",
        },
      }),
    ).toBe(1);
    await db.twoFactor.update({
      where: { id: owner },
      data: { verified: false },
    });
    await expect(overview()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.twoFactor.update({
      where: { id: owner },
      data: { verified: true },
    });
    await db.platformPrivilege.delete({ where: { userId: owner } });
    await expect(overview()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const interruptedKey = randomUUID();
    await expect(
      db.$transaction(async (tx) => {
        await provision(
          tx,
          verified,
          "Interrupted organization",
          interruptedKey,
        );
        throw new Error("Simulated interruption before commit");
      }),
    ).rejects.toThrow("Simulated interruption");
    expect(
      await db.organization.count({
        where: { registrationKey: interruptedKey },
      }),
    ).toBe(0);
    expect((await principal(db, owner)).activeOrganizationId).toBe(org);
    await db.session.delete({ where: { id: owner } });
    await expect(principal(db, owner)).rejects.toMatchObject({
      code: "SIGN_IN_REQUIRED",
    });
  } finally {
    await deps.close();
  }
}, 30000);
