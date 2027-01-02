import { randomUUID } from "node:crypto";
import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import {
  platformAuditLog,
  platformSettings,
  platformOrganization,
  platformPlans,
  supportOverview,
  usageReport,
} from "../packages/contracts/dist/index.js";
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
      if (name === "usage") {
        // After the immediate page-width check, also verify the chart reflows
        // its own coordinate system before capturing axis labels.
        await expect
          .poll(() =>
            page
              .locator("svg.recharts-surface")
              .first()
              .evaluate((svg) => {
                const width = svg.closest(
                  ".recharts-responsive-container",
                )?.clientWidth;
                const plotted = Number(
                  svg.getAttribute("viewBox")?.split(" ")[2],
                );
                return width && Math.abs(plotted - width) <= 1;
              }),
          )
          .toBe(true);
      }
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

// A streamed navigation can briefly keep a hidden copy of the previous
// content. Keep strict checks on every matching visible element.
function visibleText(page: Page, text: string) {
  return page
    .getByRole("main")
    .getByText(text, { exact: true })
    .filter({ visible: true });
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
  const subscriptions = endpoint + "/" + id + "/subscriptions";
  const terms = await page.request.get(subscriptions);
  expect(terms.status()).toBe(200);
  expect(terms.headers()["cache-control"]).toContain("no-store");
  expect(await terms.text()).not.toContain(email);
  expect((await page.request.get(subscriptions + "?before=0")).status()).toBe(
    400,
  );
  await page.getByRole("link", { name: "Subscription and history" }).click();
  await expect(
    page.getByRole("heading", { name: "Subscription history" }),
  ).toBeVisible();
  await expect(
    visibleText(page, "No published Enterprise plan is available to assign."),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Back to organization", exact: true })
    .click();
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
  await visibleText(page, "Recent access changes").click();
  await expect(visibleText(page, "Isolated workspace review")).toBeVisible();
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

async function checkStorageValues(scope: Locator, count: number) {
  const values = scope
    .locator("dd > span")
    .filter({ hasText: /^9,007,199,254,740,993$/ });
  await expect(values).toHaveCount(count);
  for (const value of await values.all()) {
    expect(
      await value.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      }),
    ).toBe(1);
  }
}

async function checkAgreement(page: Page, info: TestInfo, id: string) {
  const profile = "/platform/organizations/" + id;
  await page.goto(profile + "/subscriptions");
  const edit = page.getByRole("button", { name: "Edit limits" });
  await expect(edit).toBeEnabled();
  await captureDirectory(page, info, "subscriptions");
  const dialog = page.getByRole("dialog");
  await page.setViewportSize({ width: 390, height: 900 });
  await checkStorageValues(page.locator("body"), 1);
  await edit.focus();
  await page.keyboard.press("Enter");
  const members = dialog.getByRole("textbox", { name: /Active members/ });
  await expect(members).toHaveValue("30");
  await expect(dialog.getByRole("textbox", { name: /Storage/ })).toHaveValue(
    "9007199254740993",
  );
  await members.fill("0");
  await dialog.getByRole("button", { name: "Review limits" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await members.fill("42");
  await dialog.getByRole("button", { name: "Review limits" }).click();
  await expect(
    dialog.getByRole("heading", { name: "Review private limits" }),
  ).toBeFocused();
  await checkStorageValues(dialog, 2);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: info.outputPath("platform-subscription-confirm-dark390.png"),
  });
  const submit = dialog.getByRole("button", { name: "Confirm change" });
  await submit.click();
  await expect(dialog.getByRole("checkbox")).toBeFocused();
  await dialog.getByRole("checkbox").check();
  await submit.click();
  const records = page
    .locator("details")
    .filter({ hasText: "Recorded limits" });
  await expect(records).toHaveCount(2);
  await records.first().locator("summary").click();
  await expect(records.first().getByText("42", { exact: true })).toBeVisible();
  await expect(
    records.first().getByText("9,007,199,254,740,993", { exact: true }),
  ).toBeVisible();
  await records.last().locator("summary").click();
  await expect(records.last().getByText("30", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1366, height: 960 });
  await page.getByRole("button", { name: "Return to Free" }).click();
  await expect(dialog.getByText(/Features removed/)).toBeVisible();
  await dialog.getByRole("checkbox").check();
  await submit.click();
  await expect(
    visibleText(page, "No published Enterprise plan is available to assign."),
  ).toBeVisible();
  await expect(edit).toHaveCount(0);
  await expect(records).toHaveCount(2);
  await page
    .getByRole("link", { name: "Back to organization", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Usage and limits" }),
  ).toBeVisible();
}

async function checkUsage(page: Page, info: TestInfo, id: string) {
  const path = "/api/v1/identity/platform/usage";
  expect((await page.request.get(path + "?days=31")).status()).toBe(400);
  const response = await page.request.get(path + "?days=7&q=" + id);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const report = usageReport.parse((await response.json()).data);
  expect(report.total).toBe(1);
  expect(report.daily).toHaveLength(7);
  expect(report.items[0]?.starts).toBeGreaterThan(0);
  const nav = page.getByRole("navigation", { name: "Platform navigation" });
  await nav.getByRole("link", { name: "Usage", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Usage", exact: true }),
  ).toBeVisible();
  const search = page.getByRole("searchbox", { name: "Organization" });
  const apply = page.getByRole("button", { name: "Apply", exact: true });
  await search.fill("No result for " + id);
  await apply.click();
  await expect(
    page.getByRole("heading", { name: "No matching records" }),
  ).toBeVisible();
  await search.fill(id);
  await page
    .getByRole("combobox", { name: "Activity period" })
    .selectOption("7");
  await page
    .getByRole("combobox", { name: "Sort organizations" })
    .selectOption("storage");
  await page
    .getByRole("combobox", { name: "Current plan" })
    .selectOption("free");
  await apply.click();
  const rows = page.getByRole("list", { name: "Organization usage" });
  await expect(rows.getByRole("listitem")).toHaveCount(1);
  await expect(rows).toContainText("North Training");
  const metric = page.getByRole("button", { name: /^Monitored/ });
  await expect(page.locator(".recharts-surface").first()).toBeVisible();
  await metric.focus();
  await page.keyboard.press("Enter");
  await expect(metric).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /^All starts/ }).click();
  await visibleText(page, "Daily figures").click();
  await expect(
    page
      .getByRole("table", { name: "Daily exam starts by UTC date" })
      .getByRole("row"),
  ).toHaveCount(8);
  const summary = rows.locator("summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(
    rows.getByRole("heading", { name: "Usage and limits" }),
  ).toBeVisible();
  await expect(rows.getByText(/^Proctoring storage/)).toBeVisible();
  await captureDirectory(page, info, "usage");
  await rows.getByRole("link", { name: /View activity/ }).click();
  await expect(page).toHaveURL(/\/platform\/usage\?q=[a-f0-9-]+&days=7$/);
  await expect(search).toHaveValue(id);
  await expect(
    page.getByRole("combobox", { name: "Activity period" }),
  ).toHaveValue("7");
}

async function checkCatalog(page: Page, info: TestInfo) {
  const path = "/api/v1/identity/platform/plans";
  const result = await page.request.get(path);
  expect(result.status()).toBe(200);
  expect(result.headers()["cache-control"]).toContain("no-store");
  const plans = platformPlans.parse((await result.json()).data).plans;
  const starter = plans.find((p) => p.tier === "starter");
  if (!starter?.proposed)
    throw Error("Expected an unpublished Starter fixture");
  // Price history is permanent even in a reused local test database.
  const annual = starter.prices.find((p) => p.cadence === "annual");
  const proposal = annual?.amountMinor === "10025" ? "100.26" : "100.25";
  expect((await page.request.get(path + "?tier=custom")).status()).toBe(400);
  await page.getByRole("link", { name: "Plans", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Free plan", exact: true }),
  ).toBeVisible();
  const catalog = page.getByRole("navigation", { name: "Plan catalog" });
  await catalog.getByRole("link", { name: /Starter/ }).click();
  await expect(
    page.getByRole("heading", { name: "Starter proposal", exact: true }),
  ).toBeVisible();
  const edit = page.getByRole("button", { name: "Edit plan" });
  await edit.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Edit Starter proposal" }),
  ).toBeFocused();
  await dialog.getByRole("checkbox", { name: "Question bank imports" }).check();
  const members = dialog.getByRole("textbox", { name: /Active members/ });
  await page.screenshot({
    path: info.outputPath("platform-plans-edit-dark1366.png"),
  });
  await members.fill("0");
  await dialog
    .getByRole("combobox", { name: "Billing interval" })
    .selectOption("annual");
  const amount = dialog.getByRole("textbox", { name: /Amount/ });
  await amount.fill("100.251");
  const reason = "Isolated Starter review";
  await dialog.getByRole("textbox", { name: /Reason for change/ }).fill(reason);
  const review = dialog.getByRole("button", { name: "Review changes" });
  await review.click();
  await expect(dialog.getByText(/Enter 1–2147483647/)).toBeVisible();
  const limit = starter.terms.limits.members === 42 ? "43" : "42";
  await members.fill(limit);
  await review.click();
  await expect(dialog.getByText(/Enter a positive NGN/)).toBeVisible();
  await amount.fill(proposal);
  await review.click();
  await expect(
    dialog.getByRole("heading", { name: "Review Starter proposal" }),
  ).toBeFocused();
  await expect(dialog.getByText("NGN " + proposal)).toBeVisible();
  await dialog.getByRole("button", { name: "Back to editing" }).click();
  await expect(amount).toHaveValue(proposal);
  await expect(members).toHaveValue(limit);
  await review.click();
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(
    dialog.getByRole("heading", { name: "Review Starter proposal" }),
  ).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: info.outputPath("platform-plans-review-dark390.png"),
  });
  const save = dialog.getByRole("button", { name: "Save revision" });
  await save.click();
  await expect(dialog.getByRole("checkbox")).toBeFocused();
  await dialog.getByRole("checkbox").check();
  await save.click();
  await expect(
    page.getByRole("status").filter({ hasText: "Starter settings saved." }),
  ).toBeVisible();
  const revision = page.locator("details").filter({ hasText: reason }).first();
  await revision.locator("summary").click();
  await expect(revision.getByText("NGN " + proposal)).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({
      hasText: "Annual",
      has: page.getByText("Latest proposal", { exact: true }),
    }),
  ).toBeVisible();
  await expect(catalog.getByRole("link", { name: /Starter/ })).toContainText(
    "Unpublished",
  );
  await captureDirectory(page, info, "plans");
}

async function checkBillingLists(
  page: Page,
  info: TestInfo,
  id: string,
  receipt: string,
  reference: string,
) {
  const endpoint = "/api/v1/identity/platform/";
  for (const path of ["subscriptions", "payments"]) {
    const response = await page.request.get(endpoint + path + "?q=" + id);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(await response.text()).not.toMatch(
      /@example|customerId|requestKey|sessionId|sealedCode|invoiceCode/,
    );
  }
  expect(
    (
      await page.request.get(
        endpoint + "payments?source=invoices&state=confirmed",
      )
    ).status(),
  ).toBe(400);
  await page.getByRole("link", { name: "Subscriptions", exact: true }).click();
  const search = page.getByRole("searchbox", {
    name: "Organization",
    exact: true,
  });
  await search.fill(id);
  await page
    .getByRole("combobox", { name: "Subscription", exact: true })
    .selectOption("free");
  await search.press("Enter");
  await expect(page).toHaveURL(/state=free/);
  const payments = page.getByRole("link", {
    name: "Payments for North Training",
  });
  await expect(payments).toHaveCount(1);
  await captureDirectory(page, info, "subscription-list");
  await payments.focus();
  await page.keyboard.press("Enter");
  const lookup = page.getByRole("searchbox", {
    name: "Organization or reference",
  });
  await expect(lookup).toHaveValue(id);
  const results = page.getByRole("list", { name: "Settled payments" });
  await expect(results.getByRole("listitem")).toHaveCount(11);
  await lookup.fill(receipt);
  await lookup.press("Enter");
  await expect(results.getByRole("listitem")).toHaveCount(1);
  await results.locator("summary").click();
  await expect(results.getByText(receipt, { exact: true })).toBeVisible();
  await expect(results.getByText("NGN 100.00", { exact: true })).toBeVisible();
  await captureDirectory(page, info, "payments");
  await page.getByRole("link", { name: "Test checkouts", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No matching records", exact: true }),
  ).toBeVisible();
  await lookup.fill(reference);
  await page
    .getByRole("combobox", { name: "Status", exact: true })
    .selectOption("review");
  await lookup.press("Enter");
  await expect(
    page
      .getByRole("list", { name: "Test checkouts" })
      .getByText("Needs review", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Test invoices", exact: true }).click();
  const invoices = page.getByRole("list", { name: "Test invoices" });
  await expect(invoices.getByText("Unverified", { exact: true })).toBeVisible();
  await invoices.locator("summary").click();
  await expect(invoices.getByText(reference, { exact: true })).toBeVisible();
  await expect(invoices.getByText("No transaction linked")).toBeVisible();
  await captureDirectory(page, info, "invoice-list");
}

function requestLookup(
  page: Page,
  path: string,
  reference: string,
  origin = new URL(page.url()).origin,
) {
  return page.request.post(path + "/lookups", {
    headers: { Origin: origin },
    data: { kind: "attempt", reference },
  });
}

async function checkSupport(
  page: Page,
  info: TestInfo,
  id: string,
  receipt: string,
  attempt: string,
) {
  const path = "/api/v1/identity/platform/organizations/" + id + "/support";
  const response = await page.request.get(path);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const overview = supportOverview.parse((await response.json()).data);
  expect(overview.id).toBe(id);
  expect(overview.settled).toBeGreaterThan(0);
  expect(overview.sandbox?.invoiceReviews).toBeGreaterThan(0);
  expect((await page.request.get(path + "?extra=1")).status()).toBe(400);
  expect(
    (
      await requestLookup(page, path, attempt, "https://example.invalid")
    ).status(),
  ).toBe(403);
  expect((await requestLookup(page, path, "incomplete")).status()).toBe(400);
  const nav = page.getByRole("navigation", { name: "Platform navigation" });
  await nav.getByRole("link", { name: "Support", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Organization" });
  await expect(
    page.getByRole("heading", { name: "Support", exact: true }),
  ).toBeVisible();
  await search.fill(id);
  await page.getByRole("button", { name: "Find organization" }).click();
  await expect(page).toHaveURL(new RegExp("support\\?q=" + id));
  const results = page.getByRole("list", { name: "Support organizations" });
  await expect(results.getByRole("listitem")).toHaveCount(1);
  const link = results.getByRole("link").filter({ hasText: id });
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Exam processing" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Test billing" }),
  ).toBeVisible();
  await page.waitForLoadState("load");
  const form = page.getByRole("form", { name: "Record lookup" });
  const input = form.getByRole("textbox", { name: "Record ID" });
  const kind = form.getByRole("combobox", { name: "Record type" });
  const submit = form.getByRole("button", { name: "Check record" });
  await input.fill("incomplete");
  await input.press("Enter");
  await expect(form.getByRole("alert")).toContainText("Enter the full ID");
  await input.fill(attempt);
  await submit.click();
  const finalized = page.getByRole("heading", { name: "Exam finalized" });
  await expect(finalized).toBeVisible();
  expect(page.url()).not.toContain(attempt);
  await kind.selectOption("export");
  await expect(finalized).toHaveCount(0);
  await input.fill(randomUUID());
  await submit.click();
  await expect(
    page.getByRole("heading", { name: "No matching record", exact: true }),
  ).toBeVisible();
  await kind.selectOption("receipt");
  await input.fill(receipt);
  await submit.click();
  await expect(
    page.getByRole("heading", { name: "Settled payment", exact: true }),
  ).toBeVisible();
  expect(page.url()).not.toContain(receipt);
  await captureDirectory(page, info, "support");
  await page.getByRole("link", { name: "Back to support" }).click();
  await expect(search).toHaveValue(id);
}

async function checkAudit(
  page: Page,
  info: TestInfo,
  id: string,
  receipt: string,
) {
  const path = "/api/v1/identity/platform/audit";
  for (const invalid of [
    "activity=session.revoked",
    "from=2025-01-02&to=2025-01-01",
    "raw=true",
    "before=bad",
  ]) {
    expect((await page.request.get(path + "?" + invalid)).status()).toBe(400);
  }
  const response = await page.request.get(path + "?activity=support&q=" + id);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  const body = await response.json();
  const log = platformAuditLog.parse(body.data);
  expect(
    log.items.some((e) => e.action === "platform.support.receipt.matched"),
  ).toBe(true);
  expect(
    log.items.some((e) => e.action === "platform.support.export.missing"),
  ).toBe(true);
  expect(log.items.every((e) => e.organization?.id === id)).toBe(true);
  expect(JSON.stringify(body)).not.toContain(receipt);
  const nav = page.getByRole("navigation", { name: "Platform navigation" });
  await nav.getByRole("link", { name: "Audit logs", exact: true }).click();
  const events = page.getByRole("list", { name: "Platform audit events" });
  await expect(events.getByRole("listitem")).toHaveCount(20);
  await page.getByRole("link", { name: "Older events" }).click();
  await expect(page).toHaveURL(/before=/);
  await page.getByRole("link", { name: "Latest events" }).click();
  await expect(
    page.getByRole("link", { name: "Refresh", exact: true }),
  ).toBeVisible();
  const activity = page.getByRole("combobox", {
    name: "Activity",
    exact: true,
  });
  const search = page.getByRole("searchbox", { name: "Organization" });
  const apply = page.getByRole("button", { name: "Apply filters" });
  // Streamed navigation may retain the hidden form from the preceding page.
  const form = page.getByRole("search");
  const from = form
    .getByLabel("From (UTC)", { exact: true })
    .filter({ visible: true });
  const to = form
    .getByLabel("To (UTC)", { exact: true })
    .filter({ visible: true });
  await from.fill("2025-05-02");
  await to.fill("2025-05-01");
  await expect(to).toHaveAttribute("min", "2025-05-02");
  await apply.click();
  await expect(to).toBeFocused();
  await from.fill("");
  await to.fill("");
  await search.fill(randomUUID());
  await apply.click();
  await expect(
    page.getByRole("heading", { name: "No matching events" }),
  ).toBeVisible();
  await search.fill(id);
  await activity.selectOption("support");
  await apply.click();
  await expect(page).toHaveURL(/activity=support/);
  const found = events
    .locator("details")
    .filter({ hasText: "Payment receipt found" });
  const summary = found.locator("summary");
  await summary.focus();
  await expect(summary).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    found.getByText("platform.support.receipt.matched", { exact: true }),
  ).toBeVisible();
  await expect(events).not.toContainText(receipt);
  await captureDirectory(page, info, "audit");
  await found.getByRole("link", { name: "Filter by this operator" }).click();
  await expect(page).toHaveURL(/operator=/);
  await expect(search).toHaveValue(id);
  await expect(activity).toHaveValue("support");
  await page.getByRole("link", { name: /Remove operator filter/ }).click();
  await expect(page).not.toHaveURL(/operator=/);
  await activity.selectOption("security");
  await apply.click();
  await expect(
    events.getByText("Organization reactivated", { exact: true }),
  ).toBeVisible();
  await expect(
    events.getByText("Organization suspended", { exact: true }),
  ).toBeVisible();
  await expect(events).not.toContainText("Isolated workspace review");
}

async function checkSettings(page: Page, info: TestInfo) {
  const endpoint = "/api/v1/identity/platform/settings";
  const read = async () => {
    const response = await page.request.get(endpoint);
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    return platformSettings.parse((await response.json()).data).current;
  };
  const { revision, defaultDurationMinutes, defaultAttempts, defaultShuffle } =
    await read();
  const original = { defaultDurationMinutes, defaultAttempts, defaultShuffle };
  const duration = defaultDurationMinutes === 75 ? 90 : 75;
  const save = (data: unknown, Origin = new URL(page.url()).origin) =>
    page.request.post(endpoint + "/revisions", { headers: { Origin }, data });
  const decision = {
    revision,
    confirm: true,
    defaults: { ...original, defaultDurationMinutes: duration },
  };
  expect((await save(decision, "https://example.invalid")).status()).toBe(403);
  expect((await save({ ...decision, confirm: false })).status()).toBe(400);
  expect(
    (
      await save({ ...decision, defaults: { ...original, planId: "other" } })
    ).status(),
  ).toBe(400);
  const nav = page.getByRole("navigation", { name: "Platform navigation" });
  await nav
    .getByRole("link", { name: "Platform settings", exact: true })
    .click();
  const field = page.getByRole("spinbutton", {
    name: "Exam duration (minutes)",
  });
  await expect(field).toHaveValue(String(defaultDurationMinutes));
  await page.waitForLoadState("load");
  const review = page.getByRole("button", { name: "Review changes" });
  await expect(review).toBeDisabled();
  await field.fill("0");
  await review.click();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await field.fill(String(duration));
  await review.click();
  await expect(
    page.getByRole("heading", { name: "Review changes" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Back to edit" }).click();
  await expect(field).toHaveValue(String(duration));
  await review.focus();
  await page.keyboard.press("Enter");
  const confirm = page.getByRole("button", { name: "Confirm defaults" });
  await expect(confirm).toBeVisible();
  expect((await read()).revision).toBe(revision);
  await confirm.click();
  await expect(
    visibleText(
      page,
      "Revision " + (revision + 1) + " saved for new workspaces.",
    ),
  ).toBeVisible();
  expect(await read()).toMatchObject({
    ...decision.defaults,
    revision: revision + 1,
  });
  await captureDirectory(page, info, "settings");
  expect((await save(decision)).status()).toBe(409);
  // Restore the test cluster's original defaults. Two concurrent confirmations
  // of the same revision must produce exactly one change.
  const restore = { ...decision, defaults: original, revision: revision + 1 };
  const results = await Promise.all([save(restore), save(restore)]);
  expect(results.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect(await read()).toMatchObject({ ...original, revision: revision + 2 });
  await page.getByRole("link", { name: "View settings audit log" }).click();
  await expect(
    page
      .getByRole("list", { name: "Platform audit events" })
      .getByText("Workspace defaults changed", { exact: true })
      .first(),
  ).toBeVisible();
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
      expect(
        (
          await page.request.post(endpoint + "/settings/revisions", {
            headers: { Origin: new URL(page.url()).origin },
            data: {
              revision: 1,
              confirm: true,
              defaults: {
                defaultAttempts: 2,
                defaultDurationMinutes: 90,
                defaultShuffle: false,
              },
            },
          })
        ).status(),
      ).toBe(403);
      const support = directory + "/" + org.id + "/support";
      expect((await page.request.get(support)).status()).toBe(403);
      expect((await requestLookup(page, support, randomUUID())).status()).toBe(
        403,
      );
      for (const path of [
        "/settings",
        "/audit",
        "/usage",
        "/plans",
        "/subscriptions",
        "/payments",
        "/payments?source=invoices",
      ]) {
        expect((await page.request.get(endpoint + path)).status()).toBe(403);
      }
      expect(
        (
          await page.request.get(directory + "/" + org.id + "/subscriptions")
        ).status(),
      ).toBe(403);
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
      // Test-only records have no scheduled provider work or payment credentials.
      const { receiptId } = await db.subscriptionPayment.findFirstOrThrow({
        where: { organizationId: org.id },
        select: { receiptId: true },
      });
      const membership = await db.membership.findFirstOrThrow({
        where: { organizationId: org.id, userId: user.id },
        select: { id: true },
      });
      const reference = "pt-test-" + randomUUID();
      const checkout = await db.testCheckout.create({
        data: {
          organizationId: org.id,
          membershipId: membership.id,
          requestKey: randomUUID(),
          sessionId: randomUUID(),
          tier: "starter",
          planId: "proposal-starter",
          cadence: "monthly",
          amountMinor: 10000,
          reference,
          state: "review",
          nextCheck: null,
          expiresAt: new Date(0),
        },
      });
      const link = { checkoutId: checkout.id, organizationId: org.id };
      await db.testRenewal.create({
        data: {
          ...link,
          planCode: "fixture-" + randomUUID(),
          state: "review",
          dueAt: null,
        },
      });
      await db.testInvoice.create({
        data: {
          ...link,
          state: "unverified",
          invoiceCode: "INV_" + randomUUID(),
          periodStart: new Date(Date.UTC(2025, 0, 1)),
          periodEnd: new Date(Date.UTC(2025, 1, 1)),
        },
      });
      await checkBillingLists(page, info, org.id, receiptId, reference);
      await checkCatalog(page, info);
      await checkUsage(page, info, org.id);
      const attempt = await db.examAttempt.findFirstOrThrow({
        where: { organizationId: org.id, finishedAt: { not: null } },
        select: { id: true },
      });
      await checkSupport(page, info, org.id, receiptId, attempt.id);
      await checkAudit(page, info, org.id, receiptId);
      await checkSettings(page, info);
      // Seed a private agreement without publishing the shared Enterprise proposal.
      const plan = await db.plan.create({
        data: {
          id: randomUUID(),
          enterpriseOwnerId: org.id,
          memberLimit: 30,
          assessmentLimit: 15,
          concurrentAttemptLimit: 5,
          bankLimit: 1000,
          cohortLimit: 12,
          storageLimitBytes: 9007199254740993n,
          capabilities: ["cohortManagement", "reportExports"],
          bankImports: true,
        },
      });
      await db.organization.update({
        where: { id: org.id, planId: "free", subscriptionState: null },
        data: { planId: plan.id },
      });
      try {
        await checkAgreement(page, info, org.id);
      } finally {
        await db.organization.updateMany({
          where: { id: org.id, plan: { enterpriseOwnerId: org.id } },
          data: { planId: "free" },
        });
      }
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
