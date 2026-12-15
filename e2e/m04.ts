import { execFileSync } from "node:child_process";
import { expect, type Page, type TestInfo } from "@playwright/test";

export async function checkImport(
  page: Page,
  adminEmail: string,
  info: TestInfo,
) {
  function plan(action: "enable" | "restore") {
    execFileSync(
      process.execPath,
      ["--import", "tsx", "tests/import-plan.ts", adminEmail, action],
      { cwd: "apps/api", timeout: 20000 },
    );
  }
  plan("enable");
  try {
    await page.reload();
    const click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    await click("Import CSV");
    const template = await page.request.get("/question-bank.csv");
    expect(template.ok()).toBe(true);
    const csv = await template.text();
    const upload = async (text: string) => {
      await page.getByLabel("CSV file").setInputFiles({
        name: "questions.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(text),
      });
      await click("Validate CSV");
    };
    await upload(csv.replace("Timetable,1", "Timetable,9"));
    await expect(page.locator("ul[role=alert]")).toContainText("Row 2");
    await expect(
      page.getByRole("button", { name: "Confirm import" }),
    ).toHaveCount(0);
    await upload(csv);
    await expect(page.getByText("5 valid · 0 errors")).toBeVisible();
    await page.screenshot({
      path: info.outputPath("bank-import.png"),
      fullPage: true,
    });
    await click("Confirm import");
    await expect(page.getByText("Imported 5 questions.")).toBeVisible();
    await page.reload();
    for (const text of [
      "Which item shows the exit route?",
      "Exits must be clear.",
      "Where should you meet?",
      "Explain the evacuation procedure.",
      "Upload your route diagram.",
    ]) {
      const row = page.getByRole("listitem").filter({ hasText: text });
      await row.getByRole("button", { name: "Preview" }).click();
      await expect(page.getByText(text, { exact: true })).toBeVisible();
      await click("Back to bank");
    }
  } finally {
    plan("restore");
  }
  await page.reload();
  await expect(page.getByRole("button", { name: "Import CSV" })).toBeDisabled();
}

export async function checkOversight(page: Page, info: TestInfo) {
  await page.goto("/workspace/assessments");
  await expect(
    page.getByRole("heading", { name: "Assessment oversight" }),
  ).toBeVisible();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Training Instructor", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: /Publish|Edit|Delete|Create draft|Questions|Grade/,
    }),
  ).toHaveCount(0);
  await page.getByLabel("Search assessments").fill("training instructor");
  await page.getByRole("combobox", { name: "Status" }).selectOption("archived");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("Induction review")).toBeVisible();
  await page.getByLabel("Appearance").selectOption("light");
  await page.screenshot({
    path: info.outputPath("oversight-desktop.png"),
    fullPage: true,
  });
  await page.getByLabel("Appearance").selectOption("dark");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("oversight-mobile.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByLabel("Appearance").selectOption("light");
  await page
    .getByRole("combobox", { name: "Status" })
    .selectOption("published");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText(/No matching assessments/)).toBeVisible();
}
