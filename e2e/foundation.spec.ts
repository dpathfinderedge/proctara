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
    await page.screenshot({
      path: test.info().outputPath("status-" + appearance + ".png"),
      fullPage: true,
    });
  }
});
test("development shell navigation", async ({ page }) => {
  for (const context of [
    "admin",
    "instructor",
    "learner",
    "platform",
    "exam",
    "auth",
    "public",
  ]) {
    await page.goto("/preview/" + context);
    await expect(
      page.getByRole("heading", { name: "Shell preview" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    if (context === "admin") {
      await page.screenshot({
        path: test.info().outputPath("workspace.png"),
        fullPage: true,
      });
    }
  }
});
