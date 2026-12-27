import { readFile } from "node:fs/promises";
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
    const exportButton = report.getByRole("button", { name: "Export report" });
    await exportButton.focus();
    await report.keyboard.press("Enter");
    // Commit the real request, then simulate losing the response at the proxy.
    const endpoint = "**/api/v1/identity/organization/exports";
    const create = report.getByRole("button", { name: "Create report" });
    let firstBody: string | null = null;
    let queuedId: unknown;
    await report.route(
      endpoint,
      async (route) => {
        firstBody = route.request().postData();
        const original = await route.fetch();
        expect(original.ok()).toBe(true);
        queuedId = (await original.json()).data.id;
        await route.fulfill({
          status: 502,
          json: { error: { message: "Report response interrupted." } },
        });
      },
      { times: 1 },
    );
    await create.click();
    await expect(
      report.getByText("Report response interrupted.", { exact: true }),
    ).toBeVisible();
    expect(firstBody).toBeTruthy();
    expect(queuedId).toEqual(expect.any(String));
    const [retried] = await Promise.all([
      report.waitForResponse(endpoint),
      create.click(),
    ]);
    expect(retried.request().postData()).toBe(firstBody);
    expect((await retried.json()).data.id).toBe(queuedId);
    const getFile = report
      .getByRole("button", { name: "Download CSV" })
      .first();
    await expect(getFile).toBeVisible({ timeout: 30000 });
    const [file] = await Promise.all([
      report.waitForEvent("download"),
      getFile.click(),
    ]);
    const csv = await readFile(await file.path(), "utf8");
    expect(csv).toContain("Induction review");
    expect(csv).toContain("Completion");
    expect(csv).not.toContain("Where do you meet after evacuation?");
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
        await report.evaluate(() =>
          window.scrollTo({ top: 0, behavior: "instant" }),
        );
        await report.screenshot({
          path: info.outputPath("performance-" + theme + width + ".png"),
          fullPage: true,
        });
      }
    }
    await exportButton.click();
    await assessment.focus();
    await report.keyboard.press("Enter");
    await expect(report.getByText("Remove filter")).toHaveCount(1);
    await expect(
      report.getByRole("heading", { name: "Question outcomes" }),
    ).toBeVisible();
    await expect(report.getByRole("rowheader")).toHaveCount(3);
    await expect(
      report.getByText("Where do you meet after evacuation?"),
    ).toBeVisible();
    await expect(report.locator("img[data-test=inert]")).toHaveCount(0);
    for (const theme of ["light", "dark"]) {
      await report.setViewportSize({ width: 1366, height: 950 });
      await report.getByLabel("Appearance").selectOption(theme);
      await expect(report.locator("html")).toHaveClass(new RegExp(theme));
      for (const width of [1366, 390]) {
        await report.setViewportSize({ width, height: 950 });
        const comparison = report.getByRole("region", {
          name: "Comparison data",
        });
        await expect
          .poll(() =>
            comparison.evaluate(
              (element) => element.scrollWidth <= element.clientWidth,
            ),
          )
          .toBe(true);
        await comparison.screenshot({
          path: info.outputPath("questions-" + theme + width + ".png"),
        });
      }
    }
    await report.getByLabel("Search comparison rows").fill("after evacuation");
    await report.getByRole("button", { name: "Search comparisons" }).click();
    await expect(report.getByRole("rowheader")).toHaveCount(1);
    await expect(
      report.getByText("Where do you meet after evacuation?"),
    ).toBeVisible();
    await report.getByRole("button", { name: /Remove filter/ }).click();
    await expect(assessment).toBeVisible();
    await expect(compare.locator('option[value="question"]')).toHaveCount(0);
    await assessment.click();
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
    await overview
      .getByRole("button", { name: /Filter by Induction review/ })
      .first()
      .click();
    await expect(
      overview.getByRole("heading", { name: "Question outcomes" }),
    ).toBeVisible();
    await expect(overview.getByRole("rowheader")).toHaveCount(3);
    await expect(
      overview.getByText("Where do you meet after evacuation?"),
    ).toHaveCount(0);
    await overview.getByLabel("Compare by").selectOption("instructor");
    await expect(
      overview.getByRole("columnheader", { name: "Instructor", exact: true }),
    ).toBeAttached();
    await expect(overview.getByRole("rowheader").first()).toBeVisible();
    await overview.goto("/workspace/audit");
    await overview.getByRole("button", { name: "Export report" }).click();
    for (const format of ["xlsx", "pdf"]) {
      await overview.getByLabel("Report format").selectOption(format);
      await overview.getByRole("button", { name: "Create report" }).click();
      await expect(
        overview.getByText("Audit log · " + format.toUpperCase(), {
          exact: true,
        }),
      ).toBeVisible();
    }
    for (const [name, signature] of [
      ["Download XLSX", "PK"],
      ["Download PDF", "%PDF-"],
    ] as const) {
      const button = overview.getByRole("button", { name });
      await expect(button).toBeVisible({ timeout: 30000 });
      const [file] = await Promise.all([
        overview.waitForEvent("download"),
        button.click(),
      ]);
      const content = await readFile(await file.path());
      expect(content.subarray(0, signature.length).toString()).toBe(signature);
    }
    for (const theme of ["light", "dark"]) {
      await overview.getByLabel("Appearance").selectOption(theme);
      await expect(overview.locator("html")).toHaveClass(new RegExp(theme));
      for (const width of [1366, 390]) {
        await overview.setViewportSize({ width, height: 950 });
        const panel = overview
          .getByRole("button", { name: "Export report" })
          .locator("..");
        await expect
          .poll(() => panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
          .toBe(true);
        await panel.screenshot({
          path: info.outputPath("exports-audit-" + theme + width + ".png"),
        });
      }
    }
  } finally {
    await overview.close();
  }
}
