import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import {
  principal,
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
    await expect(
      db.$transaction((tx) => acceptInvitation(tx, actor, token)),
    ).rejects.toMatchObject({ code: "INVITATION_UNAVAILABLE" });
    const attempts = await Promise.allSettled(
      [1, 2].map(() =>
        db.$transaction((tx) => acceptInvitation(tx, recipient, token)),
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
    await db.session.delete({ where: { id: owner } });
    await expect(principal(db, owner)).rejects.toMatchObject({
      code: "SIGN_IN_REQUIRED",
    });
  } finally {
    await deps.close();
  }
}, 30000);
