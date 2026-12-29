import { readFile } from "node:fs/promises";
import { expect, type Page, type TestInfo } from "@playwright/test";

export async function checkBilling(page: Page, info: TestInfo) {
  const billing = await page.context().newPage();
  try {
    await billing.setViewportSize({ width: 1366, height: 930 });
    await billing.goto("/workspace/billing");
    await expect(
      billing.getByRole("heading", { name: "Current plan" }),
    ).toBeVisible();
    await expect(
      billing.getByText("No payment card required.", { exact: false }),
    ).toBeVisible();
    await expect(
      billing.getByRole("link", { name: "Billing", exact: true }).first(),
    ).toBeVisible();
    await expect(
      billing.getByText("Exams in progress", { exact: true }),
    ).toBeVisible();
    const compare = billing.getByRole("link", {
      name: "Compare plans",
      exact: true,
    });
    await compare.focus();
    await billing.keyboard.press("Enter");
    await expect(billing).toHaveURL(/#compare-plans$/);
    const annual = billing.getByRole("button", { name: "Annual", exact: true });
    await annual.focus();
    await billing.keyboard.press("Space");
    await expect(annual).toHaveAttribute("aria-pressed", "true");
    await expect(
      billing.getByRole("table", { name: /annual billing/ }),
    ).toBeVisible();
    await expect(billing.getByText("Price pending")).toHaveCount(2);
    await expect(billing.getByText(/Live checkout is off/)).toBeVisible();
    await expect(
      billing.getByRole("button", { name: /subscribe|checkout|upgrade/i }),
    ).toHaveCount(0);
    await billing.getByRole("button", { name: "Monthly" }).click();
    await billing.getByRole("button", { name: "Refresh", exact: true }).click();
    if (info.project.name !== "desktop") return;
    for (const theme of ["light", "dark"]) {
      await billing.setViewportSize({ width: 1366, height: 930 });
      await billing.getByLabel("Appearance").selectOption(theme);
      await expect(billing.locator("html")).toHaveClass(new RegExp(theme));
      for (const width of [1366, 390]) {
        await billing.setViewportSize({ width, height: 930 });
        await billing.evaluate(() =>
          window.scrollTo({ top: 0, behavior: "instant" }),
        );
        await expect
          .poll(() =>
            billing.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          )
          .toBe(true);
        const region = billing.getByRole("region", { name: "Plan comparison" });
        if (width === 390) {
          const selector = billing.getByLabel("View plan");
          await selector.focus();
          await selector.selectOption("professional");
          await expect(
            region.getByRole("columnheader", { name: /Professional/ }),
          ).toBeVisible();
          await expect(
            region.getByRole("columnheader", { name: /Starter/ }),
          ).toHaveCount(0);
          expect(
            await region.evaluate((el) => el.scrollWidth <= el.clientWidth),
          ).toBe(true);
          await billing.evaluate(() =>
            window.scrollTo({ top: 0, behavior: "instant" }),
          );
        }
        await billing.screenshot({
          path: info.outputPath("billing-" + theme + width + ".png"),
          fullPage: true,
        });
      }
    }
    await checkEnterpriseContact(billing, info);
    await sandboxPreview(billing, info);
    await invoiceNotificationPreview(billing, info);
  } finally {
    await billing.close();
  }
}

async function checkEnterpriseContact(page: Page, info: TestInfo) {
  const panel = page.getByRole("region", { name: "Enterprise plans" });
  const start = panel.getByRole("button", { name: "Contact sales" });
  const cancel = panel.getByRole("button", { name: "Cancel" });
  await start.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Space");
  await expect(start).toBeVisible();
  await start.click();
  await expect(panel).toContainText("No email leaves this environment");
  const email = await panel.locator("strong").innerText();
  for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width: 1366, height: 930 });
    await page.getByLabel("Appearance").selectOption(theme);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 930 });
      expect(
        await panel.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await panel.locator("..").screenshot({
        path: info.outputPath("enterprise-" + theme + width + ".png"),
      });
    }
  }
  const sent = page.waitForResponse(
    (res) =>
      res.url().endsWith("/organization/enterprise-inquiries") &&
      res.request().method() === "POST",
  );
  await panel.getByRole("button", { name: "Queue preview" }).click();
  expect((await sent).ok()).toBe(true);
  await expect(panel.getByRole("status")).toContainText(
    "Mailpit accepted the preview",
    { timeout: 45000 },
  );
  const mail = process.env.MAILPIT_API_ORIGIN ?? "http://127.0.0.1:58025";
  const inbox = await (
    await page.request.get(mail + "/api/v1/messages")
  ).json();
  const messages = inbox.messages.filter(
    (item: { To: { Address: string }[]; Subject: string }) =>
      item.Subject === "Proctara Enterprise inquiry" &&
      item.To.some((to) => to.Address === "sales@proctara.test"),
  );
  const bodies = await Promise.all(
    messages.map(async ({ ID }: { ID: string }) =>
      String(
        (await (await page.request.get(mail + "/api/v1/message/" + ID)).json())
          .Text,
      ),
    ),
  );
  expect(bodies.filter((text) => text.includes(email))).toHaveLength(1);
  await page.reload();
  await expect(panel.getByRole("status")).toContainText(
    "Mailpit accepted the preview",
  );
  await expect(start).toHaveCount(0);
  await expect(
    page.getByText("No payment card required.", { exact: false }),
  ).toBeVisible();
}

// Exercise the admin link without requiring Paystack credentials in CI.
async function invoiceNotificationPreview(page: Page, info: TestInfo) {
  await page.route(/\/api\/v1\/identity\/notices(?:\?.*)?$/, async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    const { data } = await response.json();
    await route.fulfill({
      response,
      json: {
        data: {
          ...data,
          next: null,
          unread: 1,
          items: [
            {
              id: "852b0350-de0d-4565-a484-6b56c397a2b6",
              message:
                "The sandbox payment for the period starting 2027-01-27 UTC needs attention. Review the invoice in Billing. No real charge or change to workspace access.",
              target: "billing",
              createdAt: "2027-01-27T10:00:00.000Z",
              readAt: null,
            },
          ],
        },
      },
    });
  });
  await page.goto("/account#notifications");
  const inbox = page.getByRole("region", { name: "Notifications" });
  const link = inbox.getByRole("link", { name: "View billing", exact: true });
  await expect(link).toHaveAttribute("href", "/workspace/billing");
  for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width: 1366, height: 930 });
    await page.getByLabel("Appearance").selectOption(theme);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 930 });
      await link.focus();
      await expect
        .poll(() => inbox.evaluate((el) => el.scrollWidth <= el.clientWidth))
        .toBe(true);
      await inbox.screenshot({
        path: info.outputPath("billing-notice-" + theme + width + ".png"),
      });
    }
  }
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/workspace\/billing$/);
}

// Isolate the enabled controls. No provider credentials or checkout links
// are involved in this browser layout and interaction check.
async function sandboxPreview(page: Page, info: TestInfo) {
  const path = "**/api/v1/identity/organization/test-checkouts";
  let created = false;
  let recurring = false;
  let stopped = false;
  let ended = false;
  let overdue = false;
  let scheduled = false;
  const item = {
    renewal: null,
    id: "e5a9e59d-aa3e-4d11-9ed0-d00195b46934",
    reference: "pt-test-861ebe83-5267-4a88-bb6a-b636ea54d975",
    state: "pending",
    tier: "professional",
    cadence: "annual",
    amountMinor: 10000,
    currency: "NGN",
    createdAt: "2026-12-26T10:00:00.000Z",
    canCheck: true,
    canOpen: true,
  };
  const subscription = () => ({
    ...item,
    canReplace: stopped && !overdue && !ended && !scheduled,
    id: "2331883e-6688-4931-a7bd-edd4db86df7e",
    reference: "pt-test-62141a57-3122-4338-acba-c3458816bdcf",
    canOpen: false,
    state: "confirmed",
    renewal: {
      state: overdue ? "attention" : stopped ? "nonRenewing" : "active",
      period: overdue
        ? { state: "pastDue", periodEnd: "2027-12-29T10:00:00.000Z" }
        : ended
          ? { state: "expired", periodEnd: null }
          : {
              state: stopped ? "cancelling" : "active",
              periodEnd: "2027-12-26T10:00:00.000Z",
            },
      nextPaymentAt: stopped ? null : "2027-12-26T10:00:00.000Z",
      checkedAt: item.createdAt,
      stopping: false,
    },
  });
  const invoicesPath = "**/api/v1/identity/organization/test-invoices";
  const next = () => ({
    ...item,
    id: "af088447-05e4-46e2-83a5-6bf01020aa93",
    reference: "pt-test-7dd6c3c4-dc04-4498-b2cf-17bd0e2d3502",
    tier: "starter",
    cadence: "monthly",
    canOpen: false,
    startsAt: "2027-12-26T10:00:00.000Z",
    renewal: {
      ...subscription().renewal,
      state: "active",
      period: null,
      nextPaymentAt: "2027-12-26T10:00:00.000Z",
    },
  });
  const paid = {
    id: "ce5b4927-0166-4d56-9765-7a80a8417d69",
    reference: subscription().reference,
    tier: "professional",
    cadence: "annual",
    state: "paid",
    amountMinor: 10000,
    currency: "NGN",
    paidAt: item.createdAt,
    checkedAt: item.createdAt,
    periodStart: item.createdAt,
    periodEnd: "2027-12-26T10:00:00.000Z",
  };
  const failed = {
    ...paid,
    id: "4ee565ec-7c1e-4a55-b4f7-66cd6c5a777d",
    state: "attention",
    paidAt: null,
    periodStart: "2025-12-26T10:00:00.000Z",
    periodEnd: item.createdAt,
  };
  await page.route(invoicesPath, (route) =>
    route.fulfill({
      json: { data: { items: [paid, failed], next: failed.id } },
    }),
  );
  await page.route(invoicesPath + "?after=" + failed.id, (route) =>
    route.fulfill({
      json: { data: { items: [{ ...failed, state: "reversed" }], next: null } },
    }),
  );
  await page.route(invoicesPath + "/" + paid.id + "/receipt", (route) =>
    route.fulfill({ json: { data: paid } }),
  );
  await page.route(path + "/" + subscription().id + "/stop", (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({});
    stopped = true;
    return route.fulfill({ json: { data: subscription() } });
  });
  await page.route(path, (route) => {
    if (route.request().method() === "POST") {
      if (stopped) {
        expect(route.request().postDataJSON()).toEqual({
          tier: "starter",
          cadence: "monthly",
          recurring: true,
          expectedAmountMinor: 10000,
          requestKey: expect.any(String),
          replacement: {
            checkoutId: subscription().id,
            startsAt: next().startsAt,
          },
        });
        scheduled = true;
        return route.fulfill({ json: { data: next() } });
      }
      expect(route.request().postDataJSON()).toEqual({
        tier: "professional",
        cadence: "annual",
        recurring: created,
        expectedAmountMinor: 10000,
        requestKey: expect.any(String),
      });
      if (created) {
        recurring = true;
        return route.fulfill({ json: { data: subscription() } });
      }
      created = true;
      return route.fulfill({ json: { data: item } });
    }
    return route.fulfill({
      json: {
        data: {
          amountMinor: 10000,
          asOf: ended || overdue ? "2027-12-26T10:00:00.000Z" : item.createdAt,
          recurringBlocked: recurring && !ended,
          recurringEnabled: true,
          items: scheduled
            ? [next(), subscription(), item]
            : recurring
              ? [subscription(), item]
              : created
                ? [item]
                : [],
        },
      },
    });
  });
  await page.route("**/api/v1/identity/organization/billing", async (route) => {
    const response = await route.fetch();
    const { data } = await response.json();
    const periodEnd = new Date(Date.now() + 3600000).toISOString();
    await route.fulfill({
      response,
      json: {
        data: {
          ...data,
          current: {
            ...data.current,
            tier: "professional",
            state: "trial",
            periodEnd,
          },
          affectedAssignments: [
            {
              id: "42aa8ea7-b76b-4460-bc69-ef097a9d1e39",
              security: "browser",
              startsAt: periodEnd,
              endsAt: new Date(Date.now() + 7200000).toISOString(),
            },
          ],
        },
      },
    });
  });
  await page.goto("/workspace/billing?reference=untrusted");
  const impact = page.getByRole("region", {
    name: "Proctored exams to review",
  });
  await expect(impact.getByText(/Browser ·/)).toBeVisible();
  await expect(impact).toContainText("Exams already in progress can continue.");
  const region = page.getByRole("region", { name: "Test payments" });
  await expect(region.getByText("No test payments yet.")).toBeVisible();
  await region.getByLabel("Test plan").selectOption("professional");
  await region.getByLabel("Test interval").selectOption("annual");
  await region.getByRole("button", { name: "Start test payment" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    region.getByRole("button", { name: "Open Paystack" }),
  ).toBeEnabled();
  await expect(region.getByRole("status")).toContainText(
    "Your test payment is ready",
  );
  await expect(region.getByText("Pending", { exact: true })).toBeVisible();
  await expect(region.getByText("Confirmed", { exact: true })).toHaveCount(0);
  const toggle = region.getByRole("checkbox", { name: /Simulate recurring/ });
  await expect(toggle).not.toBeChecked();
  await toggle.focus();
  await page.keyboard.press("Space");
  await region.getByRole("button", { name: "Start test payment" }).click();
  await expect(region.getByText("Renewal active")).toBeVisible();
  await expect(toggle).toHaveCount(0);
  const stop = region.getByRole("button", { name: "Stop renewal" });
  await stop.click();
  await region.getByRole("button", { name: "Keep renewal" }).click();
  expect(stopped).toBe(false);
  await stop.focus();
  await page.keyboard.press("Enter");
  await expect(region.getByText(/Stop future test payments/)).toBeVisible();
  const show = region.getByRole("button", { name: "Subscription invoices" });
  await show.focus();
  await page.keyboard.press("Enter");
  const history = region.getByRole("region", { name: "Subscription invoices" });
  await expect(history.getByText("Needs attention")).toBeVisible();
  const receipt = history.getByRole("button", { name: /Download receipt/ });
  await expect(receipt).toHaveCount(1);
  const saving = page.waitForEvent("download");
  await receipt.click();
  const file = await saving;
  expect(file.suggestedFilename()).toBe(
    "proctara-test-receipt-" + paid.id + ".txt",
  );
  const text = await readFile(await file.path(), "utf8");
  expect(text).toContain("Simulation only");
  expect(text).toContain("NGN 100.00");
  expect(text).toContain(paid.reference);
  await history.getByRole("button", { name: "Older invoices" }).click();
  await expect(history.getByText("Reversed")).toBeVisible();
  await expect(receipt).toHaveCount(0);
  await history.getByRole("button", { name: "Newer invoices" }).click();
  await expect(receipt).toBeVisible();
  for (const theme of ["light", "dark"]) {
    await page.setViewportSize({ width: 1366, height: 930 });
    await page.getByLabel("Appearance").selectOption(theme);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    for (const width of [1366, 390]) {
      await page.setViewportSize({ width, height: 930 });
      await expect
        .poll(() =>
          region.evaluate(
            (el) =>
              el.scrollWidth <= el.clientWidth &&
              document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
      await impact.screenshot({
        path: info.outputPath("expiry-" + theme + width + ".png"),
      });
      await region.locator("..").screenshot({
        path: info.outputPath("sandbox-" + theme + width + ".png"),
      });
    }
  }
  await region.getByRole("button", { name: "Confirm stop" }).click();
  await expect(region.getByText("Renewal stopped")).toBeVisible();
  await expect(stop).toHaveCount(0);
  await expect(toggle).toHaveCount(0);
  await expect(region.getByText(/Test access ends/)).toContainText("UTC");
  await expect(region.getByText(/Only one-time tests/)).toBeVisible();
  const change = region.getByRole("button", {
    name: "Change plan",
    exact: true,
  });
  await change.focus();
  await page.keyboard.press("Enter");
  const form = region.getByRole("form", { name: "Change test subscription" });
  const confirm = form.getByRole("button", { name: "Confirm change" });
  await expect(confirm).toBeDisabled();
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(scheduled).toBe(false);
  await change.click();
  await form.getByLabel("New plan").selectOption("starter");
  await form.getByLabel("New interval").selectOption("monthly");
  await expect(form).toContainText("26 Dec 2027, 10:00 UTC");
  for (const [theme, width] of [
    ["dark", 390],
    ["light", 1366],
    ["dark", 1366],
    ["light", 390],
  ] as const) {
    await page.setViewportSize({ width, height: 930 });
    await page.getByLabel("Appearance").selectOption(theme);
    await expect(page.locator("html")).toHaveClass(new RegExp(theme));
    expect(
      await form.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth &&
          document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await form.screenshot({
      path: info.outputPath("change-" + theme + width + ".png"),
    });
  }
  await confirm.focus();
  await page.keyboard.press("Enter");
  await expect(region.getByText("Scheduled", { exact: true })).toBeVisible();
  await expect(change).toHaveCount(0);
  await page.reload();
  await expect(region.getByText("Scheduled", { exact: true })).toBeVisible();
  scheduled = false;
  ended = true;
  await page.reload();
  await expect(region.getByText(/Simulated access ended/)).toBeVisible();
  await expect(toggle).toBeVisible();
  await expect(toggle).not.toBeChecked();
  overdue = true;
  ended = false;
  await page.reload();
  await expect(region.getByText(/Three-day test grace/)).toContainText(
    "29 Dec 2027, 10:00 UTC",
  );
  await expect(toggle).toHaveCount(0);
  await region
    .getByRole("listitem")
    .filter({ hasText: "Three-day test grace" })
    .screenshot({ path: info.outputPath("grace-mobile.png") });
}
