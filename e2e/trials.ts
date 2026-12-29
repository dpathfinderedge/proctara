import { expect, type Page, type TestInfo } from "@playwright/test";
import type { PrismaClient } from "../apps/api/src/generated/prisma/client";
import { readEnvironment } from "../apps/api/src/config";
import { dispatchSubscription } from "../apps/api/src/billing/subscriptions";

export async function checkTrial(
  page: Page,
  info: TestInfo,
  db: PrismaClient,
  organizationId: string,
) {
  if (info.project.name !== "desktop") return;
  const env = readEnvironment();
  if (
    env.APP_ENV !== "test" ||
    env.MAIL_MODE !== "mailpit" ||
    !["localhost", "127.0.0.1"].includes(new URL(env.DATABASE_URL).hostname)
  )
    throw Error("Trial fixtures require isolated local services");
  const planId = "proposal-professional";
  const admin = await db.membership.findFirstOrThrow({
    where: { organizationId, role: "admin" },
    select: { user: { select: { email: true } } },
  });
  const published = await db.plan.updateMany({
    where: { id: planId, tier: "professional", proposed: true },
    data: { proposed: false },
  });
  expect(published.count).toBe(1);
  const billing = await page.context().newPage();
  try {
    await billing.goto("/workspace/billing");
    const offer = billing.getByRole("region", { name: "Professional trial" });
    const review = offer.getByRole("button", { name: "Review trial" });
    await review.focus();
    await billing.keyboard.press("Enter");
    await expect(offer).toBeFocused();
    await billing.keyboard.press("Tab");
    await expect(offer.getByRole("button", { name: "Cancel" })).toBeFocused();
    await billing.keyboard.press("Space");
    await expect(review).toBeVisible();
    await review.click();
    await expect(offer).toContainText("No card or payment is required");
    for (const theme of ["light", "dark"]) {
      await billing.setViewportSize({ width: 1366, height: 930 });
      await billing.getByLabel("Appearance").selectOption(theme);
      await expect(billing.locator("html")).toHaveClass(new RegExp(theme));
      for (const width of [1366, 390]) {
        await billing.setViewportSize({ width, height: 930 });
        expect(
          await offer.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        await offer.locator("..").screenshot({
          path: info.outputPath("trial-" + theme + width + ".png"),
        });
      }
    }
    const activate = offer.getByRole("button", { name: "Start 14-day trial" });
    await activate.focus();
    await billing.keyboard.press("Enter");
    const current = billing.getByRole("region", { name: "Current plan" });
    await expect(current).toContainText("Trial ends");
    await expect(current).toContainText("Professional");
    await expect(offer).toHaveCount(0);
    await billing.reload();
    await expect(current).toContainText("with no charge");
    await current.screenshot({ path: info.outputPath("trial-active.png") });
    const change = await db.subscriptionChange.findFirstOrThrow({
      where: { organizationId, state: "trial" },
    });
    // Exercise the real dispatch immediately instead of waiting for the 30s schedule.
    await dispatchSubscription(db, env, change.id);
    await billing.goto("/workspace");
    await expect(
      billing.getByText("Organization Admin · Professional trial", {
        exact: true,
      }),
    ).toBeVisible();
    await billing.goto("/workspace/cohorts");
    await expect(
      billing.getByLabel("Cohort name", { exact: true }),
    ).toBeVisible();
    const mail = process.env.MAILPIT_API_ORIGIN ?? "http://127.0.0.1:58025";
    await expect
      .poll(
        async () => {
          const inbox = await (
            await billing.request.get(mail + "/api/v1/messages")
          ).json();
          return inbox.messages.filter(
            (item: { To: { Address: string }[]; Subject: string }) =>
              item.Subject === "Your Professional trial has started" &&
              item.To.some((to) => to.Address === admin.user.email),
          ).length;
        },
        { timeout: 30000 },
      )
      .toBe(1);
    // Advance this disposable term to its deadline and exercise the API before cleanup.
    await db.organization.update({
      where: { id: organizationId },
      data: { periodEnd: new Date(Date.now() - 1000) },
    });
    await billing.goto("/workspace/billing");
    await expect(current).toContainText("Your workspace is now on Free");
    await expect(offer).toHaveCount(0);
  } finally {
    await db.$transaction([
      db.organization.update({
        where: { id: organizationId },
        data: {
          planId: "free",
          priceId: null,
          subscriptionState: null,
          periodEnd: null,
        },
      }),
      db.plan.update({ where: { id: planId }, data: { proposed: true } }),
    ]);
    await billing.close();
  }
}
