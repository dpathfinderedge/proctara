import { expect, type Page, type TestInfo } from "@playwright/test";
export async function checkDashboards(
  admin: Page,
  instructor: Page,
  learner: Page,
  info: TestInfo,
) {
  for (const [role, source, action] of [
    ["learner", learner, "Result history"],
    ["instructor", instructor, "Assignments and grading"],
    ["admin", admin, "Assessment oversight"],
  ] as const) {
    const tab = await source.context().newPage();
    try {
      await tab.goto("/workspace/dashboard");
      const region = tab.getByRole("region", { name: "Assessment activity" });
      await expect(region.getByRole("link", { name: action })).toBeVisible();
      await expect(
        region.getByText("Induction review", { exact: true }).first(),
      ).toBeVisible();
      if (role === "learner") {
        await expect(region.getByText("Released results")).toBeVisible();
        await expect(
          region.getByText("Pass rate", { exact: true }),
        ).toHaveCount(0);
        await expect(
          region.getByText(/v1 · (Browser|Webcam|Standard)/),
        ).toHaveCount(0);
      } else {
        await expect(
          region.getByText("Pass rate", { exact: true }),
        ).toBeVisible();
        await expect(
          region.getByText(/v1 · (Browser|Webcam|Standard)/).first(),
        ).toBeVisible();
      }
      for (const theme of ["light", "dark"]) {
        await tab.setViewportSize({ width: 1366, height: 920 });
        await tab.getByLabel("Appearance").selectOption(theme);
        await expect(tab.locator("html")).toHaveClass(new RegExp(theme));
        for (const width of [1366, 390]) {
          await tab.setViewportSize({ width, height: 920 });
          await expect
            .poll(() =>
              tab.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
            )
            .toBe(true);
          await region.screenshot({
            path: info.outputPath(
              "activity-" + role + "-" + theme + width + ".png",
            ),
          });
        }
      }
    } finally {
      await tab.close();
    }
  }
}
