import { expect, type Page, type TestInfo } from "@playwright/test";
import { readEnvironment } from "../apps/api/src/config";
import { services } from "../apps/api/src/services";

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
        await page.getByLabel("Appearance").selectOption(theme);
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
    } finally {
      await db.platformPrivilege.delete({ where });
    }
    expect((await read()).status()).toBe(403);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Platform overview" }),
    ).toHaveCount(0);
  } finally {
    await deps.close();
  }
}
