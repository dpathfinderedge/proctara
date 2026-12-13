import { test, expect } from "@playwright/test";
test("live dependency status and persisted appearance", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Available", { exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByText("Skip to content")).toBeFocused();
  for (const appearance of ["dark", "light"]) {
    await page.getByLabel("Appearance").selectOption(appearance);
    await expect(page.locator("html")).toHaveClass(new RegExp(appearance));
    await page.reload();
    await expect(page.locator("html")).toHaveClass(new RegExp(appearance));
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test.info().outputPath("status-" + appearance + ".png"),
      fullPage: true,
    });
  }
});
test("production excludes development shell previews", async ({ page }) => {
  for (const context of [
    "admin",
    "instructor",
    "learner",
    "platform",
    "exam",
    "auth",
    "public",
  ]) {
    const response = await page.goto("/preview/" + context);
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole("heading", { name: "Shell preview" }),
    ).toHaveCount(0);
  }
});
