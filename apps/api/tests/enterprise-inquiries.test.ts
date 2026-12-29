import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { expect, test, vi } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision, type Actor } from "../src/identity/tenancy.js";
import { deliverPending } from "../src/identity/mail.js";
import { requestInquiry } from "../src/billing/enterprise-inquiries.js";
import { billing } from "../src/billing/overview.js";

test("Enterprise contact is consented, tenant-bound, replay-safe and rechecked at delivery", async () => {
  const settings = readEnvironment();
  if (settings.APP_ENV !== "test") throw Error("Use isolated test services");
  const env = { ...settings, MAIL_MODE: "mailpit" as const };
  const deps = services(env);
  const { db } = deps;
  const smtp = vi
    .spyOn(nodemailer, "createTransport")
    .mockImplementation(() => {
      throw Error("Temporary mail failure");
    });
  try {
    async function account() {
      const id = randomUUID();
      await db.user.create({
        data: {
          id,
          name: "Contact fixture",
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
        provision(tx, await principal(tx, id), "Sales fixture", randomUUID()),
      );
      return principal(db, id);
    }
    const admin = await account();
    const other = await account();
    const organizationId = admin.activeOrganizationId;
    if (!organizationId) throw Error("Missing workspace");
    const input = {
      requestKey: randomUUID(),
      preview: true,
      shareEmail: true,
      expectedEmail: admin.user.email,
    };
    const submit = (actor: Actor, body: unknown = input) =>
      db.$transaction((tx) => requestInquiry(tx, actor, env, body));
    const snapshot = () => billing(db, admin, env);
    expect((await snapshot()).enterpriseContact).toEqual({
      email: admin.user.email,
      preview: true,
      latest: null,
      canRequest: true,
    });
    await expect(
      submit({ ...other, activeOrganizationId: organizationId }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      submit(admin, { ...input, to: "other@example.test" }),
    ).rejects.toThrow();
    await expect(
      submit(admin, { ...input, shareEmail: false }),
    ).rejects.toThrow();
    await expect(
      submit(admin, { ...input, expectedEmail: other.user.email }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      submit(admin, { ...input, preview: false }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      db.$transaction((tx) =>
        requestInquiry(tx, admin, { ...env, MAIL_MODE: "resend" }, input),
      ),
    ).rejects.toMatchObject({ status: 403 });
    await db.organization.update({
      where: { id: organizationId },
      data: { requireAdminMfa: true },
    });
    await expect(submit(admin)).rejects.toMatchObject({
      code: "SECOND_FACTOR_REQUIRED",
    });
    await db.organization.update({
      where: { id: organizationId },
      data: { requireAdminMfa: false },
    });
    const member = await db.membership.create({
      data: { organizationId, userId: other.user.id, role: "learner" },
    });
    const second = { ...other, activeOrganizationId: organizationId };
    const another = {
      ...input,
      expectedEmail: second.user.email,
      requestKey: randomUUID(),
    };
    await expect(submit(second, another)).rejects.toMatchObject({
      status: 403,
    });
    await db.membership.update({
      where: { id: member.id },
      data: { role: "admin" },
    });
    const [first, replay] = await Promise.all([submit(admin), submit(admin)]);
    expect(first).toEqual(replay);
    expect(first).toMatchObject({
      canRequest: false,
      latest: { state: "queued" },
    });
    await expect(submit(second, another)).rejects.toMatchObject({
      code: "INQUIRY_EXISTS",
    });
    expect(
      (await billing(db, other, env)).enterpriseContact?.latest,
    ).toBeNull();
    expect(
      JSON.stringify((await billing(db, second, env)).enterpriseContact),
    ).not.toContain(admin.user.email);
    const where = { organizationId };
    expect(await db.enterpriseInquiry.count({ where })).toBe(1);
    expect(
      await db.auditEvent.count({
        where: { ...where, action: "enterprise.requested" },
      }),
    ).toBe(1);
    const queued = await db.enterpriseInquiry.findFirstOrThrow({
      where,
      include: { delivery: true },
    });
    if (!queued.delivery) throw Error("Missing queued message");
    expect(queued.delivery.payload).not.toContain(admin.user.email);
    const id = queued.delivery.id;
    await deliverPending(db, env, id);
    expect(smtp).toHaveBeenCalledTimes(1);
    expect((await snapshot()).enterpriseContact?.latest?.state).toBe("queued");
    await db.mailDelivery.update({
      where: { id },
      data: { availableAt: new Date(0) },
    });
    await db.membership.update({
      where: { id: queued.memberId },
      data: { role: "instructor" },
    });
    await deliverPending(db, env, id);
    expect(smtp).toHaveBeenCalledTimes(1);
    expect(await db.mailDelivery.findUnique({ where: { id } })).toBeNull();
    expect((await billing(db, second, env)).enterpriseContact).toMatchObject({
      latest: { state: "failed" },
      canRequest: true,
    });
    await submit(second, another);
    const retry = await db.enterpriseInquiry.findFirstOrThrow({
      where: { ...where, state: "queued" },
    });
    if (!retry.deliveryId) throw Error("Missing retry");
    await db.mailDelivery.update({
      where: { id: retry.deliveryId },
      data: { createdAt: new Date(0) },
    });
    await deliverPending(db, env, retry.deliveryId);
    expect(smtp).toHaveBeenCalledTimes(1);
    expect(
      await db.enterpriseInquiry.count({
        where: { ...where, state: "failed" },
      }),
    ).toBe(2);
    expect((await billing(db, second, env)).current.tier).toBe("free");
  } finally {
    smtp.mockRestore();
    await deps.close();
  }
}, 60000);
