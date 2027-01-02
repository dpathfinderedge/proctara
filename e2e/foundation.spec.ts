import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { publicSite } from "../packages/contracts/dist/index.js";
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
    await expect(
      page.getByRole("region", { name: "Compare plans" }),
    ).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath("status-" + appearance + ".png"),
      fullPage: true,
    });
  }
});
test("public assessment, plans and private demo routing", async ({
  page,
  request,
}, info) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(10000);
  await page.goto("/");
  await expect(page.getByLabel("Appearance")).toBeEnabled();
  const route = "/api/v1/identity/public/";
  const site = await request.get(route + "site");
  expect(site.status()).toBe(200);
  const body = await site.json();
  const { catalog, contact } = publicSite.parse(body.data);
  expect(contact).toBe("preview");
  expect(JSON.stringify(body)).not.toContain("sales@");
  expect(catalog.some((p) => p.tier === "free")).toBe(true);
  for (const plan of catalog.filter((p) => p.proposed))
    expect(plan.prices).toEqual([]);
  const header = page.getByRole("banner");
  const menu = header.getByRole("button", { name: "Open menu" });
  if (info.project.name === "mobile") await menu.tap();
  await expect(header.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(header.getByRole("link", { name: "Log in" })).toHaveAttribute(
    "href",
    "/login",
  );
  await expect(
    header.getByRole("link", { name: "Get started free" }),
  ).toHaveAttribute("href", "/register");
  if (info.project.name === "mobile") {
    await header.getByRole("link", { name: "Log in" }).press("Escape");
    await expect(menu).toBeFocused();
  }
  const comparison = page.getByRole("region", { name: "Compare plans" });
  await expect(comparison).toBeVisible();
  if (info.project.name === "mobile") {
    await comparison.evaluate((el) => {
      el.scrollIntoView();
      el.scrollLeft = el.scrollWidth;
    });
    await expect(
      comparison.getByRole("columnheader", { name: /Enterprise/ }),
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  const check = page.getByRole("button", { name: "Check answer" });
  await expect(check).toBeDisabled();
  await page.getByRole("radio", { name: "North" }).check();
  await check.click();
  await expect(page.getByText(/Try again. Look for/)).toBeVisible();
  await page.getByRole("radio", { name: "East" }).check();
  await check.click();
  await expect(page.getByText("Correct. East reached 92%.")).toBeVisible();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(check).toBeDisabled();
  const email = randomUUID() + "@example.test";
  const data = { email, interest: "demo", learners: "1–50" };
  const origin = new URL(page.url()).origin;
  const submit = async (input: object, Origin = origin) =>
    (
      await request.post(route + "inquiries", {
        headers: { Origin },
        data: input,
        timeout: 10000,
      })
    ).status();
  expect(await submit(data, "https://outside.example.test")).toBe(403);
  expect(await submit({ ...data, to: email })).toBe(400);
  expect(await submit({ ...data, email: "bad" })).toBe(400);
  await page.getByRole("link", { name: "Request a demo" }).click();
  await expect(page).toHaveURL(/#contact$/);
  const form = page.getByRole("form", { name: "Contact Proctara" });
  const send = form.getByRole("button", { name: "Send inquiry" });
  async function sendInquiry() {
    if (info.project.name !== "mobile") return send.click();
    await send.evaluate((button) =>
      button.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await expect(send).toBeInViewport({ ratio: 0.99 });
    // On long emulated mobile pages the protocol's content quad can differ
    // from the viewport hit test. Tap the verified on-screen center.
    const point = await send.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      if (!button.contains(document.elementFromPoint(x, y)))
        throw Error("Inquiry button is obscured");
      return { x, y };
    });
    await page.touchscreen.tap(point.x, point.y);
  }
  await sendInquiry();
  await expect(form.getByText("Enter a valid work email.")).toBeVisible();
  await form.getByLabel("Work email").fill(email);
  await sendInquiry();
  await expect(
    page.getByRole("heading", { name: "Demo inquiry queued locally" }),
  ).toBeVisible();
  const mailOrigin = process.env.MAILPIT_API_ORIGIN ?? "http://127.0.0.1:58025";
  await expect
    .poll(
      async () => {
        const inbox = await (
          await request.get(mailOrigin + "/api/v1/messages")
        ).json();
        for (const msg of inbox.messages) {
          if (msg.Subject !== "Proctara website · Product demo") continue;
          const detail = await (
            await request.get(mailOrigin + "/api/v1/message/" + msg.ID)
          ).json();
          if (String(detail.Text).includes(email))
            return msg.To.map((t: { Address: string }) => t.Address);
        }
        return [];
      },
      { timeout: 30000, intervals: [500, 1000, 2000] },
    )
    .toEqual(["sales@proctara.test"]);
  expect(await submit(data)).toBe(200);
  expect(await submit({ ...data, email: email.toUpperCase() })).toBe(429);
  for (const path of ["privacy", "terms"]) {
    await page.goto("/" + path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      new RegExp(path + " overview", "i"),
    );
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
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
