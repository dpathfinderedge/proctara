import { checkBilling } from "./billing";
import { checkTrial } from "./trials";
import { checkReceipts } from "./receipts";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { services } from "../apps/api/src/services";
import { readEnvironment } from "../apps/api/src/config";
export async function checkOrganization(page: Page, info: TestInfo) {
  const env = readEnvironment();
  if (env.APP_ENV !== "test")
    throw Error("Organization fixtures require isolated test services.");
  const deps = services(env);
  const me = await (await page.request.get("/api/v1/identity/me")).json();
  const organizationId = me.data.activeOrganizationId;
  if (typeof organizationId !== "string")
    throw Error("Missing test organization");
  try {
    await checkBilling(page, info);
    await checkTrial(page, info, deps.db, organizationId);
    await checkReceipts(page, info, deps.db, organizationId);
    await page.goto("/workspace/learners");
    await expect(page.getByText("No eligible learners match.")).toBeVisible();
    for (const theme of ["dark", "light"]) {
      await page.getByLabel("Appearance").selectOption(theme);
      await expect(page.locator("html")).toHaveClass(new RegExp(theme));
      const search = page.getByLabel("Search learners by name or email");
      await search.focus();
      await page.keyboard.press("Tab");
      await expect(
        page.getByRole("button", { name: "Find learners" }),
      ).toBeFocused();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath("learners-" + theme + ".png"),
        fullPage: true,
      });
    }
    await page.goto("/workspace/cohorts");
    await expect(
      page.getByRole("alert").filter({ hasText: "requires a plan" }),
    ).toBeVisible();
    const plan = await deps.db.plan.create({
      data: {
        id: "e2e-" + randomUUID(),
        capabilities: ["cohortManagement"],
        cohortLimit: 2,
      },
    });
    await deps.db.organization.update({
      where: { id: organizationId },
      data: { planId: plan.id },
    });
    await page.reload();
    await page
      .getByLabel("Cohort name", { exact: true })
      .fill("December learners");
    await page
      .getByLabel("Description", { exact: true })
      .fill("Training intake");
    await page
      .getByRole("button", { name: "Create cohort", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "December learners", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "December learners", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Eligible cohort members" }),
    ).toBeVisible();
    for (const appearance of ["dark", "light"]) {
      await page.getByLabel("Appearance").selectOption(appearance);
      await expect(page.locator("html")).toHaveClass(new RegExp(appearance));
      await page.screenshot({
        path: info.outputPath(`cohorts-${appearance}.png`),
        fullPage: true,
      });
    }
    await page
      .getByRole("button", { name: "Archive cohort", exact: true })
      .click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Confirm cohort status" }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: "Archive cohort", exact: true })
      .click();
    await page.getByRole("button", { name: "Confirm cohort status" }).click();
    await expect(
      page.getByRole("button", { name: "December learners", exact: true }),
    ).toHaveCount(0);
    await page.getByLabel("Show archived cohorts").check();
    await page
      .getByRole("button", { name: "December learners", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Restore cohort", exact: true })
      .click();
    await page.getByRole("button", { name: "Confirm cohort status" }).click();
    await page.goto("/workspace/settings");
    await page
      .getByLabel("Contact email", { exact: true })
      .fill("training@example.test");
    await page.getByLabel("Timezone (IANA)").fill("Africa/Lagos");
    await page
      .getByRole("button", { name: "Save organization settings" })
      .click();
    await expect(page.getByRole("status")).toContainText(
      "Organization settings saved",
    );
    await page.reload();
    await expect(page.getByLabel("Contact email", { exact: true })).toHaveValue(
      "training@example.test",
    );
    await page.screenshot({
      path: info.outputPath("organization-settings.png"),
      fullPage: true,
    });
    await page.goto("/workspace/audit");
    await page
      .getByLabel("Exact action (optional)")
      .fill("organization.settings.updated");
    await page.getByRole("button", { name: "Filter activity" }).click();
    await expect(
      page.locator("li").filter({ hasText: "organization.settings.updated" }),
    ).toHaveCount(1);
    await page.goto("/workspace/dashboard");
    await expect(
      page.getByText("Current organization activity", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Active members", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: info.outputPath("dashboard.png"),
      fullPage: true,
    });
    if (info.project.name === "mobile") {
      await page.getByRole("button", { name: "Open navigation" }).click();
      const drawer = page.getByRole("dialog", { name: "Navigation" });
      await expect(
        drawer.getByRole("link", { name: "Dashboard" }),
      ).toHaveAttribute("aria-current", "page");
      await page.keyboard.press("Escape");
      await expect(drawer).not.toBeVisible();
    }
  } finally {
    await deps.db.organization.update({
      where: { id: organizationId },
      data: { planId: "free" },
    });
    await deps.close();
  }
  await page.goto("/workspace");
}
