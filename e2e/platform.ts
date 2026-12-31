import { expect, type Page, type TestInfo } from "@playwright/test";
import { platformOrganization } from "../packages/contracts/dist/index.js";
import { readEnvironment } from "../apps/api/src/config";
import { services } from "../apps/api/src/services";

async function captureDirectory(page: Page, info: TestInfo, name: string) {
  for (const theme of ["light", "dark"]) {
    await page
      .getByRole("combobox", { name: "Appearance", exact: true })
      .selectOption(theme);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 960 });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: info.outputPath(
          "platform-" + name + "-" + theme + width + ".png",
        ),
        fullPage: true,
      });
    }
  }
  await page.setViewportSize({ width: 1366, height: 960 });
}

async function checkDirectory(
  page: Page,
  info: TestInfo,
  endpoint: string,
  id: string,
  email: string,
) {
  expect((await page.request.get(endpoint + "?page=0")).status()).toBe(400);
  const response = await page.request.get(endpoint + "/" + id);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const payload = await response.json();
  expect(JSON.stringify(payload)).not.toContain(email);
  const profile = platformOrganization.parse(payload.data);
  await page.getByRole("link", { name: "Organizations", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Organization" });
  await search.fill("No result for " + id);
  await search.press("Enter");
  await expect(
    page.getByRole("heading", { name: "No matching organizations" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(search).toHaveValue("");
  await search.fill(profile.name.toLowerCase());
  await page
    .getByRole("combobox", { name: "Plan", exact: true })
    .selectOption(profile.tier);
  await page
    .getByRole("combobox", { name: "Subscription", exact: true })
    .selectOption(profile.state);
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("newest");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/sort=newest/);
  const link = page.getByRole("link").filter({ hasText: id });
  await expect(link).toBeVisible();
  await captureDirectory(page, info, "directory");
  await link.focus();
  await page.keyboard.press("Enter");
  const heading = page.getByRole("heading", {
    name: profile.name,
    exact: true,
  });
  await expect(heading).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Usage and limits" }),
  ).toBeVisible();
  await captureDirectory(page, info, "organization");
  await page.getByRole("link", { name: "Back to organizations" }).click();
  await expect(search).toHaveValue(profile.name.toLowerCase());
  await expect(
    page.getByRole("combobox", { name: "Plan", exact: true }),
  ).toHaveValue(profile.tier);
  await expect(
    page.getByRole("combobox", { name: "Subscription", exact: true }),
  ).toHaveValue(profile.state);
  await link.click();
  await expect(heading).toBeVisible();
  await checkAccessChanges(page, info, endpoint, id);
}

async function checkAccessChanges(
  page: Page,
  info: TestInfo,
  endpoint: string,
  id: string,
) {
  const dialog = page.getByRole("dialog");
  const appearance = page.getByRole("combobox", {
    name: "Appearance",
    exact: true,
  });
  const open = async (label: string) => {
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("textbox", { name: "Reason for change" })
      .fill("Isolated workspace review");
    await dialog.getByRole("checkbox", { name: /I reviewed/ }).check();
  };
  const capture = async (name: string) => {
    await expect(dialog).toBeVisible();
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath("platform-" + name + ".png"),
    });
  };
  await page.setViewportSize({ width: 390, height: 900 });
  await appearance.selectOption("light");
  await open("Emergency suspension");
  await dialog
    .getByRole("button", { name: "Confirm emergency suspension" })
    .click();
  await expect(
    dialog.getByText("Confirm the impact on ongoing exams."),
  ).toBeVisible();
  await capture("emergency-light390");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await page.setViewportSize({ width: 1366, height: 960 });
  await appearance.selectOption("dark");
  await open("Suspend organization");
  await capture("suspend-dark1366");
  await dialog.getByRole("button", { name: "Confirm suspension" }).click();
  await expect(
    page.getByRole("button", { name: "Reactivate organization" }),
  ).toBeEnabled();
  expect((await page.request.get("/api/v1/identity/workspace")).status()).toBe(
    403,
  );
  const filtered = await page.request.get(
    endpoint + "?access=suspended&q=" + id,
  );
  expect((await filtered.json()).data.total).toBe(1);
  await page.getByText("Recent access changes", { exact: true }).click();
  await expect(
    page.getByText("Isolated workspace review", { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 900 });
  await open("Reactivate organization");
  await capture("reactivate-dark390");
  await dialog.getByRole("button", { name: "Confirm reactivation" }).click();
  await expect(
    page.getByRole("button", { name: "Suspend organization", exact: true }),
  ).toBeEnabled();
  expect((await page.request.get("/api/v1/identity/workspace")).status()).toBe(
    200,
  );
  await page.setViewportSize({ width: 1366, height: 960 });
}

export async function checkPlatform(page: Page, info: TestInfo, email: string) {
  const env = readEnvironment();
  const url = new URL(env.DATABASE_URL);
  if (
    env.APP_ENV !== "test" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.port !== "55432" ||
    url.pathname !== "/proctara" ||
    !email.endsWith("@example.test")
  )
    throw Error("Require isolated Playwright services");
  const endpoint = "/api/v1/identity/platform";
  const read = () => page.request.get(endpoint);
  expect((await read()).status()).toBe(403);
  const deps = services(env);
  const { db } = deps;
  try {
    const user = await db.user.findUniqueOrThrow({
      where: { email },
      select: { id: true },
    });
    const where = { userId: user.id };
    const directory = endpoint + "/organizations";
    const org = await db.organization.findFirstOrThrow({
      where: { createdBy: user.id, name: "North Training" },
      select: { id: true },
    });
    const denied = async () => {
      expect((await page.request.get(directory)).status()).toBe(403);
      expect((await page.request.get(directory + "/" + org.id)).status()).toBe(
        403,
      );
    };
    await denied();
    await db.platformPrivilege.create({ data: where });
    try {
      const response = await read();
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toContain("no-store");
      const payload = await response.text();
      expect(payload).not.toContain(email);
      expect(payload).not.toContain(user.id);
      await page.goto("/platform");
      await expect(
        page.getByRole("heading", { name: "Platform overview" }),
      ).toBeVisible();
      const refresh = page.getByRole("link", { name: "Refresh overview" });
      for (const theme of ["light", "dark"]) {
        await page.setViewportSize({ width: 1366, height: 960 });
        await page
          .getByRole("combobox", { name: "Appearance", exact: true })
          .selectOption(theme);
        await expect(page.locator("html")).toHaveClass(new RegExp(theme));
        for (const width of [1366, 390]) {
          await page.setViewportSize({ width, height: 960 });
          await refresh.focus();
          await expect(refresh).toBeFocused();
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
          await page.screenshot({
            path: info.outputPath("platform-" + theme + width + ".png"),
            fullPage: true,
          });
        }
      }
      const reload = page.waitForEvent("load");
      await page.keyboard.press("Enter");
      await reload;
      await expect(
        page.getByRole("heading", { name: "Platform overview" }),
      ).toBeVisible();
      await page.setViewportSize({ width: 1366, height: 960 });
      await checkDirectory(page, info, directory, org.id, email);
    } finally {
      await db.platformPrivilege.delete({ where });
    }
    expect((await read()).status()).toBe(403);
    await denied();
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Usage and limits" }),
    ).toHaveCount(0);
    await page.goto("/platform");
    await expect(
      page.getByRole("heading", { name: "Platform overview" }),
    ).toHaveCount(0);
  } finally {
    await deps.close();
  }
}
