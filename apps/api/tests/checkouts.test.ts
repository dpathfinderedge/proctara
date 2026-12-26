import { createHmac, randomUUID, randomInt } from "node:crypto";
import { expect, test, vi } from "vitest";
import express from "express";
import request from "supertest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision } from "../src/identity/tenancy.js";
import {
  listCheckouts,
  requestCheckout,
  checkoutAction,
} from "../src/billing/checkouts.js";
import { registerWebhook } from "../src/billing/webhook.js";
import { reconcileCheckouts } from "../src/billing/reconcile.js";

test("tenant-bound test ledger handles retries, access changes and out-of-order signals", async () => {
  const settings = readEnvironment();
  if (settings.APP_ENV !== "test") throw Error("Use isolated test services");
  const key = "sk_test_" + randomUUID();
  const env = {
    ...settings,
    PAYSTACK_TEST_SECRET_KEY: key,
    PAYSTACK_TEST_WEBHOOK_SECRET: undefined,
    PAYSTACK_TEST_AMOUNT_KOBO: 10000,
  };
  const deps = services(env);
  const { db } = deps;
  const id = randomUUID();
  const providerId = randomInt(1, 1000000000);
  let responseStatus = "pending";
  let amount = 10000;
  const code = "sample_code";
  const transport = vi.fn(
    async (url: string, options: RequestInit): Promise<Response> => {
      if (url.endsWith("/initialize")) {
        const data = JSON.parse(String(options.body));
        return Response.json({
          status: true,
          data: {
            reference: data.reference,
            access_code: code,
            authorization_url: "https://checkout.paystack.com/" + code,
          },
        });
      }
      const init = JSON.parse(String(transport.mock.calls[0]?.[1].body));
      return Response.json({
        status: true,
        data: {
          reference: init.reference,
          id: providerId,
          domain: "test",
          currency: "NGN",
          amount,
          status: responseStatus,
          metadata: JSON.parse(init.metadata),
          customer: { email: init.email },
          authorization: { signature: "never-persist-this" },
        },
      });
    },
  );
  vi.stubGlobal("fetch", transport);
  try {
    async function account(userId: string) {
      await db.user.create({
        data: {
          id: userId,
          name: "Payment fixture",
          email: userId + "@example.test",
          emailVerified: true,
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
      await db.$transaction(async (tx) =>
        provision(
          tx,
          await principal(tx, userId),
          "Test workspace",
          randomUUID(),
        ),
      );
      return principal(db, userId);
    }
    const admin = await account(id);
    const other = await account(randomUUID());
    const organizationId = admin.activeOrganizationId;
    if (!organizationId) throw Error("No workspace");
    const input = {
      tier: "professional",
      cadence: "annual",
      requestKey: randomUUID(),
      expectedAmountMinor: 10000,
    };
    const create = (body: unknown) =>
      db.$transaction((tx) => requestCheckout(tx, admin, env, body));
    await expect(create({ ...input, organizationId })).rejects.toThrow();
    await expect(create({ ...input, tier: "enterprise" })).rejects.toThrow();
    await expect(
      create({ ...input, expectedAmountMinor: 5000 }),
    ).rejects.toMatchObject({ status: 409 });
    const [row, retry] = await Promise.all([create(input), create(input)]);
    expect(row).toEqual(retry);
    expect(row.state).toBe("queued");
    await expect(
      create({ ...input, cadence: "monthly" }),
    ).rejects.toMatchObject({ status: 409 });
    const where = { id: row.id };
    const run = () => reconcileCheckouts(db, env);
    await Promise.all([run(), run()]);
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, options] = transport.mock.calls[0] ?? [];
    expect(url).toBe("https://api.paystack.co/transaction/initialize");
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer " + key },
    });
    const body = JSON.parse(String(options?.body));
    expect(body).toEqual({
      amount: "10000",
      currency: "NGN",
      reference: row.reference,
      email: row.reference + "@example.com",
      metadata: expect.any(String),
      callback_url: env.WEB_ORIGIN + "/workspace/billing",
    });
    expect(body.metadata).not.toContain(organizationId);
    const stored = () => db.testCheckout.findUniqueOrThrow({ where });
    expect((await stored()).sealedCode).not.toContain(code);
    expect(await checkoutAction(db, admin, env, row.id, "open")).toEqual({
      url: "https://checkout.paystack.com/" + code,
    });
    expect(JSON.stringify(await listCheckouts(db, admin, env))).not.toContain(
      code,
    );
    expect((await listCheckouts(db, other, env)).items).toHaveLength(0);
    for (const action of ["verify", "open"] as const)
      await expect(
        checkoutAction(db, other, env, row.id, action),
      ).rejects.toMatchObject({ status: 403 });
    const org = { id: organizationId };
    await db.organization.update({
      where: org,
      data: { requireAdminMfa: true },
    });
    await expect(
      checkoutAction(db, admin, env, row.id, "open"),
    ).rejects.toMatchObject({ code: "SECOND_FACTOR_REQUIRED" });
    await db.organization.update({
      where: org,
      data: { requireAdminMfa: false },
    });

    const api = express.Router();
    registerWebhook(api, db, env);
    const app = express().use(api);
    const payload = JSON.stringify(
      {
        event: "charge.success",
        data: {
          domain: "test",
          id: providerId,
          reference: row.reference,
          customer: "never-persist-this",
        },
      },
      null,
      2,
    );
    const send = (value: string) =>
      request(app)
        .post("/webhooks/paystack")
        .type("json")
        .set(
          "X-Paystack-Signature",
          createHmac("sha512", key).update(payload).digest("hex"),
        )
        .send(value);
    await send(payload + " ").expect(401);
    await Promise.all([send(payload).expect(200), send(payload).expect(200)]);
    expect((await stored()).state).toBe("pending");
    const events = await db.testPaymentEvent.findMany({
      where: { checkoutId: row.id },
    });
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("never-persist-this");
    const check = async (expected: string) => {
      await db.testCheckout.update({ where, data: { nextCheck: new Date(0) } });
      await run();
      expect((await stored()).state).toBe(expected);
    };
    responseStatus = "success";
    amount = 9000;
    await run();
    expect((await stored()).state).toBe("review");
    amount = 10000;
    responseStatus = "failed";
    await check("failed");
    responseStatus = "success";
    await check("confirmed");
    responseStatus = "failed";
    await check("confirmed");
    expect((await stored()).sealedCode).toBeNull();
    responseStatus = "reversed";
    await check("reversed");
    await send(payload).expect(200);
    expect((await stored()).nextCheck).toBeNull();
    expect(
      (await db.organization.findUniqueOrThrow({ where: org })).planId,
    ).toBe("free");
    expect(
      await db.auditEvent.count({
        where: {
          organizationId,
          targetId: row.id,
          action: "checkout.confirmed",
        },
      }),
    ).toBe(1);

    const ambiguous = await create({ ...input, requestKey: randomUUID() });
    transport.mockRejectedValueOnce(Error("provider timeout"));
    await run();
    await db.testCheckout.update({
      where: { id: ambiguous.id },
      data: { nextCheck: new Date(0) },
    });
    await run();
    expect(transport.mock.calls.at(-1)?.[0]).toBe(
      "https://api.paystack.co/transaction/verify/" + ambiguous.reference,
    );
    expect(
      transport.mock.calls.filter(([path]) => path.endsWith("/initialize")),
    ).toHaveLength(2);
    const revoked = await create({ ...input, requestKey: randomUUID() });
    await db.session.delete({ where: { id } });
    await run();
    expect(
      (await db.testCheckout.findUniqueOrThrow({ where: { id: revoked.id } }))
        .state,
    ).toBe("cancelled");
    expect(
      transport.mock.calls.filter(([path]) => path.endsWith("/initialize")),
    ).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
    await deps.close();
  }
}, 60000);
