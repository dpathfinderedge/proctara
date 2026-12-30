import { randomInt, randomUUID } from "node:crypto";
import { expect } from "vitest";
import { formatBillingAmount } from "@proctara/contracts";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import type { Actor } from "../src/identity/tenancy.js";
import { listPayments, paymentReceipt } from "../src/billing/payments.js";

export async function checkPaymentHistory(
  db: PrismaClient,
  admin: Actor,
  other: Actor,
) {
  const organizationId = admin.activeOrganizationId;
  if (!organizationId) throw Error("Missing workspace");
  const list = (actor: Actor, query: unknown = {}) =>
    listPayments(db, actor, query);
  const receipt = (actor: Actor, id: string) =>
    db.$transaction((tx) => paymentReceipt(tx, actor, id));
  const paid = await list(admin);
  expect(paid.items.map((i) => i.price.cadence)).toEqual([
    "annual",
    "monthly",
    "monthly",
  ]);
  expect(JSON.stringify(paid)).not.toMatch(
    /providerId|organizationId|changeId|priceId|workspaceName/,
  );
  const item = paid.items[2];
  if (!item) throw Error("Missing original payment");
  const { receiptId } = item;
  const where = { id: organizationId };
  const denied = { code: "ACCESS_DENIED" };
  const unscoped = { ...admin, activeOrganizationId: null };
  await expect(list(unscoped)).rejects.toMatchObject(denied);
  await expect(receipt(unscoped, receiptId)).rejects.toMatchObject(denied);
  await expect(list(admin, { after: "bad" })).rejects.toThrow();
  await expect(list(admin, { organizationId })).rejects.toThrow();
  expect((await list(other)).items).toHaveLength(0);
  await expect(list(other, { after: receiptId })).rejects.toMatchObject(denied);
  await expect(receipt(other, receiptId)).rejects.toMatchObject(denied);
  const member = await db.membership.create({
    data: { organizationId, userId: other.user.id, role: "instructor" },
  });
  const coworker = { ...other, activeOrganizationId: organizationId };
  await expect(list(coworker)).rejects.toMatchObject(denied);
  await expect(receipt(coworker, receiptId)).rejects.toMatchObject(denied);
  await db.membership.update({
    where: { id: member.id },
    data: { role: "admin" },
  });
  expect((await list(coworker)).items).toEqual(paid.items);
  await db.membership.update({
    where: { id: member.id },
    data: { active: false },
  });
  await expect(receipt(coworker, receiptId)).rejects.toMatchObject(denied);
  await db.organization.update({ where, data: { requireAdminMfa: true } });
  await expect(receipt(admin, receiptId)).rejects.toMatchObject({
    code: "SECOND_FACTOR_REQUIRED",
  });
  await db.organization.update({
    where,
    data: {
      requireAdminMfa: false,
      name: "Changed name",
      planId: "free",
      priceId: null,
      periodEnd: null,
      subscriptionState: "expired",
    },
  });
  expect((await list(admin)).items).toEqual(paid.items);
  const doc = await receipt(admin, receiptId);
  expect(doc.workspaceName).toBe("Period fixture");
  expect(doc.item).toEqual(item);
  const pdf = await doc.pdf();
  expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  expect(pdf.toString("ascii").trimEnd().endsWith("%%EOF")).toBe(true);
  expect(
    await db.auditEvent.count({
      where: { organizationId, action: "payment.receipt", targetId: receiptId },
    }),
  ).toBe(1);

  // Equal payment timestamps must not skip or repeat a row between pages.
  const plan = await db.plan.create({ data: { id: randomUUID() } });
  const price = await db.planPrice.create({
    data: {
      planId: plan.id,
      cadence: "monthly",
      currency: "NGN",
      minorDigits: 2,
      amountMinor: 9007199254740993n,
      effectiveAt: new Date(0),
    },
  });
  const changes = await db.subscriptionChange.createManyAndReturn({
    data: Array.from({ length: 11 }, () => ({
      organizationId,
      planId: plan.id,
      priceId: price.id,
      state: "active" as const,
      periodEnd: new Date("2025-02-01T00:00:00Z"),
    })),
    select: { id: true },
  });
  const instant = new Date("2025-01-01T00:00:00Z");
  await db.subscriptionPayment.createMany({
    data: changes.map((c) => ({
      organizationId,
      changeId: c.id,
      providerId: String(randomInt(10000000000, 90000000000)),
      periodStart: instant,
      paidAt: instant,
    })),
  });
  const first = await list(admin);
  expect(first.items).toHaveLength(10);
  expect(first.next).toBe(first.items[9]?.receiptId);
  const second = await list(admin, { after: first.next });
  expect(second.next).toBeNull();
  expect(
    new Set([...first.items, ...second.items].map((p) => p.receiptId)).size,
  ).toBe(14);
  expect(second.items.map((p) => formatBillingAmount(p.price))).toEqual(
    Array(4).fill("NGN 90,071,992,547,409.93"),
  );
}
