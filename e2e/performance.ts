import { expect, type Page, type TestInfo } from "@playwright/test";

export async function checkPerformance(
  instructor: Page,
  admin: Page,
  info: TestInfo,
) {
  const report = await instructor.context().newPage();
  try {
    await report.goto("/workspace/analytics");
    const compare = report.getByLabel("Compare by");
    const assessment = report
      .getByRole("button", { name: /Filter by Induction review/ })
      .first();
    await expect(assessment).toBeVisible();
    await expect(compare.locator('option[value="instructor"]')).toHaveCount(0);
    await expect(report.getByText("Score distribution")).toBeVisible();
    await expect(
      report.locator(".recharts-bar-rectangle").first(),
    ).toBeAttached();
    for (const theme of ["light", "dark"]) {
      await report.setViewportSize({ width: 1366, height: 950 });
      await report.getByLabel("Appearance").selectOption(theme);
      await expect(report.locator("html")).toHaveClass(new RegExp(theme));
      for (const width of [1366, 390]) {
        await report.setViewportSize({ width, height: 950 });
        await expect
          .poll(() =>
            report.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        const dates = report.locator('input[type="date"]');
        await expect(dates).toHaveCount(2);
        for (const date of await dates.all()) {
          expect(
            await date.evaluate((input) => input.clientWidth),
          ).toBeGreaterThanOrEqual(160);
        }
        await report.screenshot({
          path: info.outputPath("performance-" + theme + width + ".png"),
          fullPage: true,
        });
      }
    }
    await assessment.focus();
    await report.keyboard.press("Enter");
    await expect(report.getByText("Remove filter")).toHaveCount(1);
    await compare.selectOption("learner");
    await expect(
      report.getByRole("rowheader", { name: "Alex Morgan" }),
    ).toBeVisible();
    await report
      .getByLabel("Search comparison rows")
      .fill("absent-learner-name");
    await report.getByRole("button", { name: "Search comparisons" }).click();
    await expect(report.getByText("No matching rows.")).toBeVisible();
    await expect(report.getByText("Score distribution")).toBeVisible();
    await report.getByLabel("Start date from").fill("2100-12-31");
    await report.getByLabel("Through", { exact: true }).fill("2100-01-01");
    await report.getByRole("button", { name: "Apply dates" }).click();
    await expect(report.getByText(/Choose a valid date range/)).toBeVisible();
    await report.getByLabel("Through", { exact: true }).fill("2100-12-31");
    await report.getByRole("button", { name: "Apply dates" }).click();
    await expect(report.getByText("No eligible assignments")).toBeVisible();
    await report.getByRole("button", { name: "Reset filters" }).click();
    await expect(assessment).toBeVisible();
  } finally {
    await report.close();
  }
  const overview = await admin.context().newPage();
  try {
    await overview.goto("/workspace/analytics");
    await overview.getByLabel("Compare by").selectOption("instructor");
    await expect(
      overview.getByRole("columnheader", { name: "Instructor", exact: true }),
    ).toBeAttached();
    await expect(overview.getByRole("rowheader").first()).toBeVisible();
  } finally {
    await overview.close();
  }
}
