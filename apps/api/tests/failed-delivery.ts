import type { Test } from "supertest";
import { expect, vi } from "vitest";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import { logger } from "../src/logger.js";

export async function checkFailedDelivery(
  db: PrismaClient,
  checkoutId: string,
  deliver: () => Test,
) {
  const where = { checkoutId };
  const before = await db.testRenewal.findUniqueOrThrow({ where });
  const events = () =>
    db.testPaymentEvent.count({
      where: { checkoutId, kind: "invoice.payment_failed" },
    });
  const transactions = vi.spyOn(db, "$transaction");
  const warn = vi.spyOn(logger, "warn");
  const error = vi.spyOn(logger, "error");
  try {
    const timeout = Object.assign(new Error("private provider details"), {
      code: "P2024",
      meta: { customer: "private@example.com" },
    });
    transactions.mockRejectedValueOnce(timeout).mockRejectedValueOnce(timeout);
    const unavailable = await deliver().expect(503);
    expect(unavailable.body).toMatchObject({
      error: { code: "WEBHOOK_UNAVAILABLE" },
    });
    expect(transactions).toHaveBeenCalledTimes(2);
    expect(await events()).toBe(0);
    expect(await db.testRenewal.findUniqueOrThrow({ where })).toEqual(before);
    expect(error).toHaveBeenCalledWith(
      {
        event: "invoice.payment_failed",
        reason: "P2024",
        attempt: 2,
      },
      "Paystack test webhook persistence failed",
    );

    transactions.mockRejectedValueOnce(new Error("private provider details"));
    const unexpected = await deliver().expect(500);
    expect(transactions).toHaveBeenCalledTimes(3);
    expect(await events()).toBe(0);
    expect(error).toHaveBeenCalledWith(
      {
        event: "invoice.payment_failed",
        reason: "unexpected",
        attempt: 1,
      },
      "Paystack test webhook persistence failed",
    );

    transactions.mockRejectedValueOnce(new Error("Query read timeout"));
    await deliver().expect(200);
    expect(transactions).toHaveBeenCalledTimes(5);
    expect(warn).toHaveBeenCalledWith(
      {
        event: "invoice.payment_failed",
        reason: "query_timeout",
        attempt: 1,
      },
      "Retrying Paystack test webhook persistence",
    );
    expect(await events()).toBe(1);
    expect(await db.testRenewal.findUniqueOrThrow({ where })).toMatchObject({
      version: before.version + 1,
      state: before.state,
    });
    const output = JSON.stringify([
      unavailable.body,
      unexpected.body,
      warn.mock.calls,
      error.mock.calls,
    ]);
    expect(output).not.toContain("private");
    expect(output).not.toContain(checkoutId);
    expect(output).not.toContain("INV_");
  } finally {
    transactions.mockRestore();
    warn.mockRestore();
    error.mockRestore();
  }
}
