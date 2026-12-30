import { randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";
import type { PrismaClient } from "../apps/api/src/generated/prisma/client";
import { readEnvironment } from "../apps/api/src/config";
import { validatePdf } from "../apps/api/src/files/pdf";

export async function checkReceipts(
  page: Page,
  info: TestInfo,
  db: PrismaClient,
  organizationId: string,
) {
  if (info.project.name !== "desktop") return;
  const env = readEnvironment();
  const url = new URL(env.DATABASE_URL);
  if (
    env.APP_ENV !== "test" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "55432" ||
    url.pathname !== "/proctara"
  )
    throw Error("Payment fixtures require the isolated Playwright database");

  const billing = await page.context().newPage();
  try {
    await billing.goto("/workspace/billing");
    const panel = billing.getByRole("region", { name: "Payment history" });
    await expect(panel).toContainText("No payments yet");
    // Historical fixtures only. Do not change the current workspace plan,
    // publish a price, create a checkout or contact the payment processor.
    const plan = await db.plan.create({ data: { id: "e2e-" + randomUUID() } });
    const price = await db.planPrice.create({
      data: {
        planId: plan.id,
        amountMinor: 10000n,
        currency: "NGN",
        minorDigits: 2,
        cadence: "monthly",
        effectiveAt: new Date(0),
      },
    });
    const periods = Array.from(
      { length: 11 },
      (_, i) => new Date(Date.UTC(2025, i + 1, 1)),
    );
    const changes = await db.subscriptionChange.createManyAndReturn({
      data: periods.map((periodEnd) => ({
        organizationId,
        state: "active" as const,
        planId: plan.id,
        priceId: price.id,
        periodEnd,
      })),
      select: { id: true, periodEnd: true },
    });
    await db.subscriptionPayment.createMany({
      data: changes.map((change) => {
        if (!change.periodEnd) throw Error("Missing fixture end");
        const periodStart = new Date(change.periodEnd);
        periodStart.setUTCMonth(periodStart.getUTCMonth() - 1);
        return {
          organizationId,
          workspaceName: "Example Training",
          providerId: String(randomInt(10000000000, 90000000000)),
          changeId: change.id,
          paidAt: periodStart,
          periodStart,
        };
      }),
    });
    await billing
      .getByRole("button", { name: "Refresh payment history" })
      .click();
    const receipts = panel.getByRole("button", { name: /Download PDF/ });
    await expect(receipts).toHaveCount(10);
    const next = panel.getByRole("button", { name: "Older payments" });
    await next.focus();
    await billing.keyboard.press("Enter");
    await expect(receipts).toHaveCount(1);
    await expect(panel.getByRole("heading")).toBeFocused();
    await expect(panel).toContainText("NGN 100.00");
    const receipt = receipts.first();
    for (const theme of ["light", "dark"]) {
      await billing.setViewportSize({ width: 1366, height: 930 });
      await billing.getByLabel("Appearance").selectOption(theme);
      await expect(billing.locator("html")).toHaveClass(new RegExp(theme));
      for (const width of [1366, 390]) {
        await billing.setViewportSize({ width, height: 930 });
        await receipt.focus();
        await expect
          .poll(() =>
            panel.evaluate(
              (node) =>
                node.scrollWidth <= node.clientWidth &&
                document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        await panel.screenshot({
          path: info.outputPath("receipts-" + theme + width + ".png"),
        });
      }
    }
    const endpoint = "/api/v1/identity/organization/payments";
    const mismatch = await billing.request.get(endpoint, {
      headers: { "X-Proctara-Workspace": randomUUID() },
    });
    expect(mismatch.status()).toBe(409);
    const wait = billing.waitForEvent("download");
    const response = billing.waitForResponse(
      (r) => r.url().includes(endpoint + "/") && r.url().endsWith("/receipt"),
    );
    await receipt.focus();
    await billing.keyboard.press("Enter");
    const result = await response;
    expect(result.status()).toBe(200);
    expect(result.headers()["cache-control"]).toContain("no-store");
    expect(result.headers()["content-type"]).toContain("application/pdf");
    const file = await wait;
    const id = result.url().split("/").at(-2);
    if (!id) throw Error("Missing receipt id");
    expect(file.suggestedFilename()).toBe("proctara-receipt-" + id + ".pdf");
    const pdf = await readFile(await file.path());
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    // The validator gives qpdf its own temporary copy of the downloaded bytes.
    if (process.env.CI || env.QPDF_PATH) await validatePdf(pdf, env.QPDF_PATH);
    expect(
      await db.auditEvent.count({
        where: { organizationId, action: "payment.receipt", targetId: id },
      }),
    ).toBe(1);
    await panel.getByRole("button", { name: "Newer payments" }).click();
    await expect(receipts).toHaveCount(10);
  } finally {
    await billing.close();
  }
}
