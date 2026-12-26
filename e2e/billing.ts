import { expect, type Page, type TestInfo } from "@playwright/test";

export async function checkBilling(page: Page, info: TestInfo) {
  const billing = await page.context().newPage();
  try {
    await billing.setViewportSize({ width: 1366, height: 930 });
    await billing.goto("/workspace/billing");
    await expect(
      billing.getByRole("heading", { name: "Current plan" }),
    ).toBeVisible();
    await expect(
      billing.getByText("No payment card required.", { exact: false }),
    ).toBeVisible();
    await expect(
      billing.getByRole("link", { name: "Billing", exact: true }).first(),
    ).toBeVisible();
    const compare = billing.getByRole("link", {
      name: "Compare plans",
      exact: true,
    });
    await compare.focus();
    await billing.keyboard.press("Enter");
    await expect(billing).toHaveURL(/#compare-plans$/);
    const annual = billing.getByRole("button", { name: "Annual", exact: true });
    await annual.focus();
    await billing.keyboard.press("Space");
    await expect(annual).toHaveAttribute("aria-pressed", "true");
    await expect(
      billing.getByRole("table", { name: /annual billing/ }),
    ).toBeVisible();
    await expect(billing.getByText("Price pending")).toHaveCount(2);
    await expect(billing.getByText(/Checkout is off/)).toBeVisible();
    await expect(
      billing.getByRole("button", { name: /subscribe|checkout|upgrade/i }),
    ).toHaveCount(0);
    await billing.getByRole("button", { name: "Monthly" }).click();
    await billing.getByRole("button", { name: "Refresh", exact: true }).click();
    if (info.project.name !== "desktop") return;
    for (const theme of ["light", "dark"]) {
      await billing.setViewportSize({ width: 1366, height: 930 });
      await billing.getByLabel("Appearance").selectOption(theme);
      await expect(billing.locator("html")).toHaveClass(new RegExp(theme));
      for (const width of [1366, 390]) {
        await billing.setViewportSize({ width, height: 930 });
        await billing.evaluate(() =>
          window.scrollTo({ top: 0, behavior: "instant" }),
        );
        await expect
          .poll(() =>
            billing.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        const region = billing.getByRole("region", { name: "Plan comparison" });
        if (width === 390) {
          const selector = billing.getByLabel("View plan");
          await selector.focus();
          await selector.selectOption("professional");
          await expect(
            region.getByRole("columnheader", { name: /Professional/ }),
          ).toBeVisible();
          await expect(
            region.getByRole("columnheader", { name: /Starter/ }),
          ).toHaveCount(0);
          expect(
            await region.evaluate((el) => el.scrollWidth <= el.clientWidth),
          ).toBe(true);
          await billing.evaluate(() =>
            window.scrollTo({ top: 0, behavior: "instant" }),
          );
        }
        await billing.screenshot({
          path: info.outputPath("billing-" + theme + width + ".png"),
          fullPage: true,
        });
      }
    }
  } finally {
    await billing.close();
  }
}
