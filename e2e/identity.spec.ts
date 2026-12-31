import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { randomUUID, createHmac } from "node:crypto";
import { checkDashboards } from "./dashboards";
import { checkPerformance } from "./performance";
import { checkImport, checkOversight } from "./m04";
import { checkOrganization } from "./organization";
import { checkPlatform } from "./platform";
import {
  enableMonitoring,
  trackProgress,
  checkWebcam,
  checkRetention,
  checkSignalValidation,
} from "./live-access";
const mailOrigin = process.env.MAILPIT_API_ORIGIN ?? "http://127.0.0.1:58025";
async function submitAuth(page: Page, action: "sign-in" | "sign-up") {
  const name = action === "sign-in" ? "Sign in" : "Create account";
  // CI browsers share an IP. Respect the real limiter instead of disabling it.
  for (let attempt = 0; attempt < 3; attempt++) {
    const pending = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/auth/${action}/email`) &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name }).click();
    const response = await pending;
    if (response.status() !== 429) {
      expect(response.status()).toBe(200);
      return response;
    }
    const seconds = Number(response.headers()["x-retry-after"]);
    expect(Number.isFinite(seconds) && seconds >= 0 && seconds <= 60).toBe(
      true,
    );
    await page.waitForTimeout((seconds + 1) * 1000);
  }
  throw new Error(
    `${action} remained rate limited after the server retry delay.`,
  );
}
function authenticatorCode(secret: string) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret]
    .map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((v) => parseInt(v, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const hash = createHmac("sha1", key).update(counter).digest();
  const offset = (hash.at(-1) ?? 0) & 15;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(
    6,
    "0",
  );
}
async function joinWorkspace(
  member: Page,
  request: APIRequestContext,
  link: string,
  email: string,
  password: string,
  name: string,
) {
  member.setDefaultTimeout(15000);
  await member.goto(link);
  await member.getByRole("link", { name: "Create an account" }).click();
  await member.getByLabel("Your name").fill(name);
  await member.getByLabel("Email address").fill(email);
  await member.getByLabel("Password", { exact: true }).fill(password);
  await submitAuth(member, "sign-up");
  await expect(member.locator("form").getByRole("status")).toContainText(
    "Check your email",
  );
  await member.goto(
    await verificationLink(request, email, "Verify your Proctara email"),
  );
  await member.getByLabel("Email address").fill(email);
  await member.getByLabel("Password", { exact: true }).fill(password);
  await submitAuth(member, "sign-in");
  await expect(member).toHaveURL(/\/join$/);
  await member.getByRole("button", { name: "Accept invitation" }).click();
  await expect(
    member.getByRole("heading", { name: "North Training" }),
  ).toBeVisible();
}
async function verificationLink(
  request: APIRequestContext,
  email: string,
  subject: string,
) {
  let url = "";
  await expect
    .poll(
      async () => {
        const res = await request.get(mailOrigin + "/api/v1/messages");
        const inbox = await res.json();
        const msg = inbox.messages.find(
          (m: { To: { Address: string }[]; Subject: string }) =>
            m.Subject === subject && m.To.some((x) => x.Address === email),
        );
        if (!msg) return false;
        const detail = await request.get(
          mailOrigin + "/api/v1/message/" + msg.ID,
        );
        const text = (await detail.json()).Text;
        url = String(text).match(/https?:\/\/[^\s]+/u)?.[0] ?? "";
        return !!url;
      },
      { timeout: 45000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);
  return url;
}
test("register, verify by email, provision Free, sign out and recover", async ({
  page,
  request,
  browser,
}, info) => {
  test.setTimeout(300000);
  const email = randomUUID() + "@example.test";
  const password = "Training-" + randomUUID();
  await page.goto("/workspace");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Training Admin");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Organization name").fill("North Training");
  await page.screenshot({
    path: info.outputPath("register.png"),
    fullPage: true,
  });
  await submitAuth(page, "sign-up");
  await expect(page.locator("form").getByRole("status")).toContainText(
    "Check your email",
  );
  await page.goto(
    await verificationLink(request, email, "Verify your Proctara email"),
  );
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await submitAuth(page, "sign-in");
  await expect(page).toHaveURL(/\/workspace$/);
  await page.getByRole("button", { name: "Create Free workspace" }).click();
  await expect(
    page.getByRole("heading", { name: "North Training" }),
  ).toBeVisible();
  await expect(page.getByText(/Organization Admin · Free plan/)).toBeVisible();
  await expect(page.getByText("No pending invitations.")).toBeVisible();
  for (const appearance of ["dark", "light"]) {
    await page.getByLabel("Appearance").selectOption(appearance);
    await expect(page.locator("html")).toHaveClass(new RegExp(appearance));
    // A theme change must swap the input and card colors in the same frame.
    const matchesCard = await page
      .getByLabel("Invitee email")
      .evaluate((input) => {
        const card = input.closest('[data-slot="card"]');
        if (!card) throw new Error("Missing invitation card");
        const fieldStyle = getComputedStyle(input);
        const cardStyle = getComputedStyle(card);
        return (
          fieldStyle.backgroundColor === cardStyle.backgroundColor &&
          fieldStyle.color === cardStyle.color
        );
      });
    expect(matchesCard).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: test
        .info()
        .outputPath("organization-workspace-" + appearance + ".png"),
      fullPage: true,
    });
  }
  const accountTab = await page.context().newPage();
  const frames: string[] = [];
  accountTab.on("websocket", (socket) => {
    if (new URL(socket.url()).searchParams.get("feed") === "notices")
      socket.on("framereceived", (frame) => {
        if (typeof frame.payload === "string") frames.push(frame.payload);
      });
  });
  await accountTab.goto("/workspace");
  await accountTab
    .getByRole("link", { name: "Notifications, 1 unread" })
    .click();
  const inbox = accountTab.getByRole("region", { name: "Notifications" });
  await expect(inbox.getByText("Your Free workspace is ready.")).toBeVisible();
  await expect
    .poll(() => frames.some((frame) => frame.startsWith("40{")))
    .toBe(true);
  await accountTab.screenshot({ path: info.outputPath("notifications.png") });
  const secondTab = await page.context().newPage();
  await secondTab.goto("/account#notifications");
  await secondTab
    .getByRole("button", { name: "Mark read", exact: true })
    .click();
  await expect.poll(() => frames).toContain('42["notices:changed"]');
  await expect(inbox.getByText("0 unread")).toBeVisible();
  await expect(inbox.getByText("Read", { exact: true })).toBeVisible();
  await accountTab.reload();
  await inbox.getByLabel("Unread only").check();
  await expect(inbox.getByText("No unread notifications.")).toBeVisible();
  await accountTab.close();
  await secondTab.close();
  await checkOrganization(page, info);
  if (info.project.name === "desktop") {
    const guest = randomUUID() + "@example.test";
    await page.getByLabel("Invitee email").fill(guest);
    await page.getByLabel("Organization role").selectOption("instructor");
    await page.getByRole("button", { name: "Send invitation" }).click();
    const link = await verificationLink(
      request,
      guest,
      "Invitation to North Training",
    );
    const context = await browser.newContext({
      baseURL: "http://127.0.0.1:3100",
    });
    let restoreMonitoring: (() => Promise<void>) | undefined;
    try {
      const invited = await context.newPage();
      const progress = await trackProgress(invited);
      await joinWorkspace(
        invited,
        request,
        link,
        guest,
        password,
        "Training Instructor",
      );
      await expect(
        invited.getByRole("button", { name: "Send invitation" }),
      ).toHaveCount(0);
      await invited
        .getByRole("link", { name: "Learners", exact: true })
        .click();
      await expect(
        invited.getByText("No eligible learners match."),
      ).toBeVisible();
      await invited
        .getByLabel("Search learners by name or email")
        .fill("Training");
      await invited.getByRole("button", { name: "Find learners" }).click();
      await expect(
        invited.getByText("No eligible learners match."),
      ).toBeVisible();
      await expect(invited.getByRole("checkbox")).toHaveCount(0);
      const bankClick = (name: string) =>
        invited.getByRole("button", { name, exact: true }).click();
      await invited
        .getByRole("link", { name: "Question bank", exact: true })
        .click();
      await expect(
        invited.getByRole("button", { name: "Import CSV" }),
      ).toBeDisabled();
      await bankClick("New question");
      await invited.getByLabel("Question type").selectOption("boolean");
      await invited
        .getByLabel("Question prompt")
        .fill("Keep evacuation routes clear.");
      await invited.getByLabel("Collection", { exact: true }).fill("Induction");
      await invited
        .getByLabel("Topic", { exact: true })
        .fill("Emergency procedures");
      await invited.getByLabel("Difficulty").selectOption("easy");
      await bankClick("Save question");
      await expect(invited.getByText("Question saved.")).toBeVisible();
      await bankClick("Duplicate");
      await expect(invited.getByText("Question duplicated.")).toBeVisible();
      await invited
        .getByRole("button", { name: "Edit", exact: true })
        .first()
        .click();
      await invited.getByLabel("Question prompt").fill("Report blocked exits.");
      await bankClick("Save question");
      await expect(invited.getByText("Report blocked exits.")).toBeVisible();
      await invited.screenshot({
        path: info.outputPath("bank-desktop.png"),
        fullPage: true,
      });
      await invited.getByLabel("Search questions").fill("blocked");
      await bankClick("Apply filters");
      await expect(
        invited.getByText("Keep evacuation routes clear."),
      ).toHaveCount(0);
      await bankClick("Preview");
      await expect(invited.getByText("Report blocked exits.")).toBeVisible();
      await bankClick("Back to bank");
      await invited.getByLabel("Appearance").selectOption("dark");
      await invited.setViewportSize({ width: 390, height: 844 });
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await invited.screenshot({
        path: info.outputPath("bank-mobile.png"),
        fullPage: true,
      });
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited.getByLabel("Appearance").selectOption("light");
      const alex = randomUUID() + "@example.test";
      await page.goto("/workspace");
      await page.getByLabel("Invitee email").fill(alex);
      await page.getByLabel("Organization role").selectOption("learner");
      await page.getByRole("button", { name: "Send invitation" }).click();
      const invitation = await verificationLink(
        request,
        alex,
        "Invitation to North Training",
      );
      const studentContext = await browser.newContext({
        baseURL: "http://127.0.0.1:3100",
      });
      const student = await studentContext.newPage();
      await joinWorkspace(
        student,
        request,
        invitation,
        alex,
        password,
        "Alex Morgan",
      );
      await expect(
        student.getByText("No available or upcoming assessments."),
      ).toBeVisible();
      await checkImport(invited, email, info);
      await invited
        .getByRole("link", { name: "Assessments", exact: true })
        .click();
      await invited.getByLabel("Assessment title").fill("Induction review");
      await invited.getByRole("button", { name: "Create draft" }).click();
      await invited.getByLabel("Duration in minutes").fill("42");
      await invited.getByLabel("Shuffle questions", { exact: true }).check();
      await invited.getByLabel("Shuffle answer options").check();
      await invited
        .getByLabel("Instructions")
        .fill("Read each question carefully.");
      await invited.getByLabel("Pass mark", { exact: false }).fill("70");
      await invited.getByLabel("Appearance").selectOption("dark");
      await invited.setViewportSize({ width: 390, height: 844 });
      await expect(invited.locator("html")).toHaveClass(/dark/);
      await invited.getByLabel("Instructions").focus();
      await invited.keyboard.press("Tab");
      await expect(invited.getByLabel("Duration in minutes")).toBeFocused();
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await invited.screenshot({
        path: info.outputPath("assessment-editor-mobile.png"),
        fullPage: true,
      });
      await invited.getByRole("button", { name: "Save draft" }).click();
      await expect(invited.getByText("Draft saved.")).toBeVisible();
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await invited.getByLabel("Appearance").selectOption("light");
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited.reload();
      await expect(invited.getByText(/42 min · Revision 2/)).toBeVisible();
      await invited.screenshot({
        path: info.outputPath("assessment-drafts.png"),
        fullPage: true,
      });
      const click = (name: string) =>
        invited.getByRole("button", { name, exact: true }).click();
      await click("Questions");
      await click("Multiple choice");
      await invited.getByLabel("Attach image").setInputFiles({
        name: "bad.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from("<svg/>"),
      });
      await expect(invited.getByText(/Choose a PNG or JPEG/)).toBeVisible();
      await click("Save questions");
      await expect(invited.getByText(/Enter a prompt/)).toBeVisible();
      await invited
        .getByLabel("Question prompt")
        .fill(
          'Which document describes **fire exits**? <img data-test="inert" onerror="throw 1">',
        );
      await invited
        .getByLabel("Option 1", { exact: true })
        .fill("Evacuation plan");
      await invited
        .getByLabel("Option 2", { exact: true })
        .fill("Course outline");
      await invited.getByLabel("Allow multiple correct answers").check();
      await click("Add option");
      await invited.getByLabel("Option 3", { exact: true }).fill("Exit map");
      await invited.getByLabel("Correct option 1").check();
      await invited.getByLabel("Correct option 3").check();
      await expect(invited.getByText("1 question · 1 mark")).toBeVisible();
      // Browser-only fixture for the private asset service. PostgreSQL coverage
      // separately verifies that an unknown image cannot be linked.
      const attachment = invited.getByLabel("Attach image");
      const png = await invited
        .getByRole("heading", { name: "Outline" })
        .screenshot();
      const imageId = "ccd72071-c667-4733-b771-5846151b8487";
      const base = new URL(invited.url()).origin;
      const assetPath = base + "/api/v1/identity/assets";
      const signed = base + "/test-image.png";
      await invited.route(signed, (route) =>
        route.fulfill({ contentType: "image/png", body: png }),
      );
      await invited.route(assetPath, (route) => {
        expect(route.request().postDataJSON()).toMatchObject({
          purpose: "question",
          contentType: "image/png",
          bytes: png.length,
          draftId: expect.any(String),
        });
        return route.fulfill({ json: { data: { id: imageId, url: signed } } });
      });
      await invited.route(assetPath + "/" + imageId + "/submit", (route) =>
        route.fulfill({
          json: { data: { id: imageId, state: "scanning", url: null } },
        }),
      );
      await invited.route(assetPath + "/" + imageId, (route) =>
        route.fulfill({
          json: { data: { id: imageId, state: "ready", url: signed } },
        }),
      );
      await attachment.setInputFiles({
        name: "diagram.png",
        mimeType: "image/png",
        buffer: png,
      });
      await click("Save questions");
      await expect(
        invited.getByText(/Describe the attached image/),
      ).toBeVisible();
      await invited.getByLabel("Image description").fill("Assessment outline");
      await click("Preview");
      await expect(invited.locator('img[data-test="inert"]')).toHaveCount(0);
      await expect(
        invited.getByText(/<img data-test="inert"/).last(),
      ).toBeVisible();
      await expect(
        invited.locator("strong").filter({ hasText: "fire exits" }).last(),
      ).toBeVisible();
      const illustration = invited.getByRole("img", {
        name: "Assessment outline",
      });
      await expect(illustration).toBeVisible();
      await expect
        .poll(() =>
          illustration.evaluate(
            (el) => el instanceof HTMLImageElement && el.naturalWidth > 0,
          ),
        )
        .toBe(true);
      await invited.screenshot({
        path: info.outputPath("question-image.png"),
        fullPage: true,
      });
      await click("Resume editing");
      await click("Remove image");
      await expect(attachment).toBeAttached();
      await invited.unroute(assetPath);
      await invited.unroute(assetPath + "/" + imageId);
      await invited.unroute(assetPath + "/" + imageId + "/submit");
      await invited.unroute(signed);
      await invited.screenshot({
        path: info.outputPath("question-editor.png"),
        fullPage: true,
      });
      await click("Add question");
      await invited.getByLabel("Question type").selectOption("gap");
      await invited
        .getByLabel("Question prompt")
        .fill("Where do you meet after evacuation?");
      await invited
        .getByLabel(/Accepted answers/)
        .fill("Assembly point\nMeeting point");
      await click("Move up");
      await click("Add question");
      await invited.getByLabel("Question type").selectOption("file");
      await invited
        .getByLabel("Question prompt")
        .fill("Upload your evacuation plan.");
      await invited.getByRole("checkbox", { name: "PNG" }).check();
      await invited.getByLabel("Attach image").setInputFiles({
        name: "reference.png",
        mimeType: "image/png",
        buffer: png,
      });
      await invited.getByLabel("Image description").fill("Reference plan");
      await expect(
        invited.getByRole("img", { name: "Reference plan" }),
      ).toBeVisible({ timeout: 30000 });
      await click("Save questions");
      await expect(invited.getByText("Revision 3 · Saved")).toBeVisible();
      await click("Back to drafts");
      await invited.reload();
      await click("Questions");
      await expect(invited.getByLabel(/Accepted answers/)).toHaveValue(
        "Assembly point\nMeeting point",
      );
      await click("Preview");
      await expect(
        invited
          .getByText("Where do you meet after evacuation?", { exact: true })
          .last(),
      ).toBeVisible();
      await expect(invited.getByText(/Assembly point/)).toHaveCount(0);
      await invited.getByLabel("Appearance").selectOption("dark");
      await invited.setViewportSize({ width: 390, height: 844 });
      await expect(invited.getByText("1 mark · Required")).toBeVisible();
      await invited.screenshot({
        path: info.outputPath("question-preview-mobile.png"),
        fullPage: true,
      });
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited.getByLabel("Appearance").selectOption("light");
      await click("Back to drafts");
      await click("Publish");
      await click("Confirm publication");
      await expect(invited.getByText("Published version 1.")).toBeVisible();
      await expect(
        invited.getByRole("button", { name: "Delete", exact: true }),
      ).toHaveCount(0);
      await click("Edit");
      await invited.getByLabel("Duration in minutes").fill("45");
      await click("Save draft");
      await expect(invited.getByText(/Unpublished changes/)).toBeVisible();
      await click("Publish");
      await click("Confirm publication");
      await expect(invited.getByText("Published version 2.")).toBeVisible();
      await click("Version history");
      await expect(invited.getByText(/45 min · 3 total marks/)).toBeVisible();
      await invited.getByRole("button", { name: /Version 1 / }).click();
      await expect(invited.getByText(/42 min · 3 total marks/)).toBeVisible();
      await click("Next question");
      await expect(invited.getByText("Evacuation plan")).toBeVisible();
      await invited.screenshot({
        path: info.outputPath("version-history.png"),
        fullPage: true,
      });
      await invited.getByLabel("Appearance").selectOption("dark");
      await invited.setViewportSize({ width: 390, height: 844 });
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await invited.screenshot({
        path: info.outputPath("version-mobile.png"),
        fullPage: true,
      });
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited.getByLabel("Appearance").selectOption("light");
      await click("Schedule this version");
      const date = (hours: number) =>
        new Date(Date.now() + hours * 3600000).toISOString().slice(0, 16);
      await invited.getByLabel("Starts", { exact: true }).fill(date(24));
      await invited.getByLabel("Deadline", { exact: true }).fill(date(27));
      await invited.getByLabel("Learner reminders").selectOption("60");
      await invited.getByRole("checkbox", { name: /Alex Morgan/ }).check();
      await invited.screenshot({
        path: info.outputPath("schedule-desktop.png"),
        fullPage: true,
      });
      await click("Review assignment");
      await expect(
        invited.getByText("1 recipient", { exact: true }),
      ).toBeVisible();
      await invited.getByLabel("Appearance").selectOption("dark");
      await invited.setViewportSize({ width: 390, height: 844 });
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await invited.screenshot({
        path: info.outputPath("schedule-review.png"),
        fullPage: true,
      });
      await expect(invited.getByText(/1 hour before opening/)).toBeVisible();
      const learnerEmail = await invited
        .getByText(/@example\.test$/)
        .last()
        .innerText();
      await click("Confirm assignment");
      await invited.waitForURL("**/workspace/assignments");
      expect(
        await verificationLink(request, learnerEmail.trim(), "New assignment"),
      ).toContain("/workspace");
      await invited
        .getByRole("button", { name: /Version 1 · 1 recipient/ })
        .click();
      await expect(
        invited.getByText("Alex Morgan", { exact: true }),
      ).toBeVisible();
      await invited
        .getByRole("button", { name: /Adjust time.*Alex Morgan/ })
        .click();
      await invited.getByLabel(/Extra minutes above/).fill("15");
      await invited.getByLabel("Individual deadline").fill(date(30));
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await invited.screenshot({
        path: info.outputPath("schedule-accommodation.png"),
        fullPage: true,
      });
      await click("Save timing");
      await expect(invited.getByText(/57 min total/)).toBeVisible();
      await expect(invited.getByText(/Latest extension/)).toBeVisible();
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited.getByLabel("Appearance").selectOption("light");
      await invited.screenshot({
        path: info.outputPath("schedule-saved.png"),
        fullPage: true,
      });
      await click("Edit schedule");
      await invited.getByLabel("Assignment deadline").fill(date(29));
      await invited.getByLabel("Learner reminders").selectOption("15");
      await invited.screenshot({
        path: info.outputPath("schedule-edit.png"),
        fullPage: true,
      });
      await click("Save schedule");
      await expect(
        invited.getByRole("button", { name: "Edit schedule" }),
      ).toBeVisible();
      await expect(invited.getByText(/Latest extension/)).toBeVisible();
      await expect(
        invited.getByText(/15 minutes before opening/),
      ).toBeVisible();
      await click("Add learners");
      await invited.getByRole("checkbox", { name: /Jordan Park/ }).check();
      await invited.getByLabel("Appearance").selectOption("dark");
      await invited.setViewportSize({ width: 390, height: 844 });
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await invited.screenshot({
        path: info.outputPath("schedule-add.png"),
        fullPage: true,
      });
      await click("Add selected (1)");
      await expect(
        invited.getByText("2 recipients", { exact: true }),
      ).toBeVisible();
      await invited
        .getByRole("button", { name: /Remove.*Jordan Park/ })
        .click();
      await click("Confirm removal");
      await expect(
        invited.getByText("1 recipient", { exact: true }),
      ).toBeVisible();
      await expect(invited.getByText(/57 min total/)).toBeVisible();
      await student.reload();
      await expect(student.getByText(/57 min/)).toBeVisible();
      await student
        .getByRole("link", { name: "View all", exact: true })
        .click();
      await student
        .getByRole("button", { name: "Upcoming", exact: true })
        .click();
      await student.getByRole("link", { name: /57 min/ }).click();
      await expect(
        student.getByText("57 minutes", { exact: true }),
      ).toBeVisible();
      await expect(student.getByText("Evacuation plan")).toHaveCount(0);
      await student.getByLabel("Appearance").selectOption("light");
      await student.getByRole("button", { name: "Run checks" }).press("Enter");
      await expect(student.getByText("Checks passed")).toBeVisible();
      await student.screenshot({
        path: info.outputPath("schedule-learner.png"),
        fullPage: true,
      });
      await student.getByLabel("Appearance").selectOption("dark");
      await student.setViewportSize({ width: 390, height: 844 });
      expect(
        await student.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await student.screenshot({
        path: info.outputPath("schedule-learner-mobile.png"),
        fullPage: true,
      });
      await click("Cancel assignment");
      await click("Confirm cancellation");
      await expect(
        invited.getByText("cancelled", { exact: true }),
      ).toBeVisible();
      await student.reload();
      await expect(student.getByText("Entry unavailable")).toBeVisible();
      await expect(
        student.getByRole("button", { name: "Run checks" }),
      ).toHaveCount(0);
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited
        .getByRole("link", { name: "Assessments", exact: true })
        .first()
        .click();
      await click("Version history");
      await invited.getByRole("button", { name: /Version 1 / }).click();
      await expect(invited.getByText(/42 min · 3 total marks/)).toBeVisible();
      restoreMonitoring = await enableMonitoring(invited);
      await click("Schedule this version");
      await invited.getByLabel("Browser proctoring").check();
      await invited.getByLabel(/Block copy/).check();
      await invited.getByLabel(/Require fullscreen/).check();
      await invited.getByLabel("Webcam-assisted exam").check();
      await invited.getByLabel("Result release").selectOption("manual");
      await invited.getByLabel("Starts", { exact: true }).fill(date(-1));
      await invited.getByLabel("Deadline", { exact: true }).fill(date(4));
      await invited.getByRole("checkbox", { name: /Alex Morgan/ }).check();
      await click("Review assignment");
      await click("Confirm assignment");
      await invited.waitForURL("**/workspace/assignments");
      await student.goto("/workspace/my-assessments");
      await student.getByRole("link", { name: /42 min/ }).click();
      // The fake Chromium device is local. Exercise both refusal and real stream shutdown.
      await expect(
        student.getByRole("button", { name: "Start exam" }),
      ).toHaveCount(0);
      await student.evaluate(() => {
        Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
          configurable: true,
          value: () =>
            Promise.reject(new DOMException("Denied", "NotAllowedError")),
        });
      });
      await student.getByRole("button", { name: "Check camera" }).click();
      await expect(student.getByText(/Camera access denied/)).toBeVisible();
      // Start with a clean document after the simulated permission rejection.

      await student.reload();
      await student.getByRole("button", { name: "Check camera" }).waitFor();
      await student.evaluate(() => {
        const get = navigator.mediaDevices.getUserMedia.bind(
          navigator.mediaDevices,
        );
        navigator.mediaDevices.getUserMedia = async (constraints) => {
          const stream = await get(constraints).catch((error: unknown) => {
            Object.assign(window, {
              cameraFailure: error instanceof Error ? error.name : "Unknown",
            });
            throw error;
          });
          Object.assign(window, { checkedTracks: stream.getTracks() });
          return stream;
        };
      });
      await student.getByRole("button", { name: "Check camera" }).click();
      const cameraStatus = student
        .getByRole("region", { name: "Camera readiness" })
        .getByRole("status");
      await expect(cameraStatus).not.toHaveText(/in progress/, {
        timeout: 22000,
      });
      const failure = await student.evaluate(() =>
        Reflect.get(window, "cameraFailure"),
      );
      expect(failure).toBeUndefined();
      await expect(cameraStatus).toHaveText(
        "Camera check passed. Camera stopped.",
      );
      expect(
        await student.evaluate(() =>
          (
            window as Window & { checkedTracks?: MediaStreamTrack[] }
          ).checkedTracks?.map((t) => [t.kind, t.readyState]),
        ),
      ).toEqual([["video", "ended"]]);
      await student.screenshot({
        path: info.outputPath("camera-readiness.png"),
        fullPage: true,
      });
      await student
        .getByRole("button", { name: "Request browser-only exam" })
        .click();
      await expect(
        student.getByText(/Waiting for your instructor/),
      ).toBeVisible();
      await invited
        .getByRole("button", { name: /Version 1 · 1 recipient.*active/i })
        .first()
        .click();
      await click("Approve browser only");
      await click("Confirm approval");
      await expect(
        invited.getByText(/Browser-only alternative · approved/),
      ).toBeVisible();
      await click("All assignments");
      const refreshDecision = student.getByRole("button", {
        name: "Refresh decision",
      });
      if (await refreshDecision.isVisible()) await refreshDecision.click();
      await expect(
        student.getByText(/Browser-only alternative approved/),
      ).toBeVisible();
      // Install before the exam records performance.now(). Installing during
      // the countdown would replace its monotonic time origin mid-attempt.
      await student.clock.install();
      await expect(
        student.getByText(/Clipboard contents stay private/),
      ).toBeVisible();
      const press = async (name: string) => {
        const button = student.getByRole("button", { name, exact: true });
        if (name === "Start exam" || name === "Resume exam") {
          await expect(button).toBeDisabled();
          await student.getByLabel(/I understand the browser rules/).check();
        }
        await button.click();
      };
      await press("Run checks");
      await student.screenshot({
        path: info.outputPath("browser-notice.png"),
        fullPage: true,
      });
      await press("Start exam");
      const room = student.getByRole("dialog", { name: "Assessment" });
      await expect(room.getByText("Browser proctoring active")).toBeVisible();
      expect(
        await room.evaluate((el) =>
          el.dispatchEvent(
            new Event("paste", { bubbles: true, cancelable: true }),
          ),
        ),
      ).toBe(false);
      const reported = student.waitForResponse(
        (r) => r.url().endsWith("/signals") && r.request().method() === "POST",
      );
      await student.evaluate(() => window.dispatchEvent(new Event("blur")));
      await checkSignalValidation(student, await reported);
      await student.evaluate(() => document.exitFullscreen());
      const answerField = room
        .locator("fieldset input, fieldset textarea")
        .first();
      await expect(answerField).toBeDisabled();
      await press("Return to fullscreen");
      await expect(answerField).toBeEnabled();
      const prompt = room.getByRole("heading", { level: 2 });
      const firstPrompt = await prompt.innerText();
      const attemptsPath = "**/api/v1/assignments/mine/*/attempts";
      const timer = room.getByRole("timer");
      const remaining = async () =>
        (await timer.innerText())
          .split(":")
          .reduce((total, part) => total * 60 + Number(part), 0);
      let checkedChoices = false;
      let checkedRetry = false;
      let testedOffline = false;
      const respond = async (offline = false) => {
        const picker = room.locator('input[type="file"]');
        if (await picker.count()) {
          await expect
            .poll(() =>
              room
                .getByRole("img", { name: "Reference plan" })
                .evaluate(
                  (el) => el instanceof HTMLImageElement && el.naturalWidth > 0,
                ),
            )
            .toBe(true);
          await picker.setInputFiles({
            name: "wrong.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("bad"),
          });
          await expect(room.getByText(/Choose a permitted/)).toBeVisible();
          await student.route(
            "**/exam-test/quarantine/**",
            (route) => route.abort("connectionreset"),
            { times: 1 },
          );
          await picker.setInputFiles({
            name: "interrupted.png",
            mimeType: "image/png",
            buffer: png,
          });
          await expect(room.getByText(/Upload incomplete/)).toBeVisible();
          await expect(
            room.getByRole("button", { name: "Attach file" }),
          ).toHaveCount(0);
          await expect(
            room.getByRole("button", { name: /Next question|Submit exam/ }),
          ).toBeDisabled();
          await press("Discard upload");
          await expect(room.getByText("interrupted.png")).toHaveCount(0);
          await picker.setInputFiles({
            name: "plan.png",
            mimeType: "image/png",
            buffer: png,
          });
          await expect(room.getByText(/Scan passed/)).toBeVisible({
            timeout: 30000,
          });
          // Chromium cannot resize a fullscreen window. Exercise recovery
          // at each viewport while keeping the pending upload intact.
          const resizeExam = async (size: {
            width: number;
            height: number;
          }) => {
            await student.evaluate(() => document.exitFullscreen());
            await expect(
              room.getByRole("button", { name: "Return to fullscreen" }),
            ).toBeVisible();
            await student.setViewportSize(size);
            await press("Return to fullscreen");
            await expect(
              room.getByRole("button", { name: "Return to fullscreen" }),
            ).toHaveCount(0);
          };
          const previousSize = student.viewportSize();
          await resizeExam({ width: 1280, height: 800 });
          await student.screenshot({
            path: info.outputPath("schedule-attachment.png"),
          });
          await resizeExam({ width: 390, height: 844 });
          await room
            .getByRole("button", { name: "Attach file" })
            .scrollIntoViewIfNeeded();
          expect(
            await room.evaluate((el) => el.scrollWidth <= el.clientWidth),
          ).toBe(true);
          await student.screenshot({
            path: info.outputPath("schedule-attachment-mobile.png"),
          });
          if (previousSize) await resizeExam(previousSize);
          await press("Attach file");
          await expect(room.getByText("Attached and saved")).toBeVisible();
          await expect(room.getByText("Answer saved")).toBeVisible();
          return;
        }
        if (offline) testedOffline = true;
        if (offline) await student.context().setOffline(true);
        const gap = room.getByLabel("Your answer");
        const isGap = !!(await gap.count());
        if (isGap) await gap.fill("Assembly point");
        else {
          await room.getByLabel("Evacuation plan").check();
          await room.getByLabel("Exit map").check();
        }
        if (offline) {
          await expect(room.getByText("Unsaved changes")).toBeVisible();
          const start = await remaining();
          for (const days of [1, -1]) {
            const before = await remaining();
            await student.clock.setSystemTime(
              new Date(Date.now() + days * 86400000),
            );
            await expect.poll(remaining).toBeLessThan(before);
            expect(await remaining()).toBeGreaterThan(start - 15);
          }
          await student.clock.setSystemTime(new Date());
          // Only browser time advances. The server still permits this edit.
          // A real missed server deadline is covered by the database test.
          await student.clock.fastForward(45 * 60 * 1000);
          await expect(timer).toHaveText("00:00:00");
          await expect(
            room.getByText(/Reconnect to check the deadline/),
          ).toBeVisible();
          await expect(
            room.getByRole("button", { name: /Next question|Submit exam/ }),
          ).toBeDisabled();
          const firstRequest = student.waitForRequest(
            (request) =>
              request.method() === "POST" &&
              request.url().endsWith("/attempts"),
          );
          await student.context().setOffline(false);
          expect((await firstRequest).postDataJSON().action).toBe("read");
        }
        await expect(room.getByText("Answer saved")).toBeVisible();
        if (!isGap) {
          const labels = room.locator("label:has(input[type=checkbox])");
          const order = await labels.allTextContents();
          expect(order).toHaveLength(3);
          const question = await prompt.innerText();
          await student.reload();
          await press("Run checks");
          await press("Resume exam");
          await expect(prompt).toHaveText(question);
          await expect(labels).toHaveText(order);
          await expect(room.getByLabel("Evacuation plan")).toBeChecked();
          await expect(room.getByLabel("Exit map")).toBeChecked();
          await expect(room.getByLabel("Course outline")).not.toBeChecked();
          checkedChoices = true;
          return;
        }

        // Revert to the previous answer while a committed save is in flight.
        // Drop its acknowledgement and verify the revert reaches the server.
        let dropped = false;
        await student.route(attemptsPath, async (route) => {
          const command = route.request().postDataJSON();
          if (command.action !== "save" || dropped) return route.continue();
          const response = await route.fetch();
          expect((await response.json()).data.answer).toBe("Meeting point");
          await gap.fill("Assembly point");
          await student.context().setOffline(true);
          dropped = true;
          return route.abort("failed");
        });
        await gap.fill("Meeting point");
        await expect.poll(() => dropped).toBe(true);
        await expect(room.getByText("Unsaved changes")).toBeVisible();
        await student.unroute(attemptsPath);
        await student.context().setOffline(false);
        await expect(room.getByText("Answer saved")).toBeVisible();
        await student.reload();
        await press("Run checks");
        await press("Resume exam");
        await expect(gap).toHaveValue("Assembly point");
        checkedRetry = true;
      };
      await respond();
      await room
        .getByRole("button", { name: "Flag for review" })
        .press("Enter");
      await expect(
        room.getByRole("button", { name: "Remove flag" }),
      ).toBeVisible();
      await room.getByText("Questions", { exact: true }).click();
      const flagged = room.getByRole("button", {
        name: "Question 1, answered, flagged",
      });
      await expect(flagged).toHaveAttribute("aria-current", "step");
      expect(
        await room.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await student.screenshot({
        path: info.outputPath("schedule-exam-mobile.png"),
      });
      await press("Exit exam");
      const exit = student.getByRole("dialog", {
        name: "Exit without submitting?",
      });
      await expect(exit.getByText(/timer keeps running/)).toBeVisible();
      await exit.getByRole("button", { name: "Keep working" }).press("Enter");
      await expect(exit).not.toBeVisible();
      await expect(prompt).toHaveText(firstPrompt);
      await press("Exit exam");
      await student.screenshot({ path: info.outputPath("schedule-exit.png") });
      await press("Exit without submitting");
      await expect(room).toHaveCount(0);
      await student.getByLabel("Appearance").selectOption("light");
      await student.setViewportSize({ width: 1280, height: 800 });
      await press("Run checks");
      await press("Resume exam");
      await expect(prompt).toHaveText(firstPrompt);
      await expect(
        room.getByRole("button", { name: "Remove flag" }),
      ).toBeVisible();
      await expect(room.getByText("Answer saved")).toBeVisible();
      await press("Next question");
      await expect(prompt).not.toHaveText(firstPrompt);
      await respond(true);
      const secondPrompt = await prompt.innerText();
      await press("Next question");
      await expect(prompt).not.toHaveText(secondPrompt);
      await respond(!testedOffline);
      expect(testedOffline).toBe(true);
      expect(checkedChoices).toBe(true);
      expect(checkedRetry).toBe(true);
      await restoreMonitoring();
      restoreMonitoring = undefined;
      const { changes } = progress;
      await invited
        .getByRole("button", { name: /Version 1 · 1 recipient.*active/i })
        .first()
        .click();
      await expect(
        invited.getByText(/Live progress requires a plan/),
      ).toBeVisible();
      await expect(invited.getByText("No submissions yet")).toBeVisible();
      await invited.screenshot({
        path: info.outputPath("progress-restricted.png"),
        fullPage: true,
      });
      await expect(invited.getByText("3 of 3 answered")).toHaveCount(0);
      const dashboard = await invited.context().newPage();
      await dashboard.goto("/workspace/monitoring");
      await expect(
        dashboard.getByText(/Live monitoring is unavailable on this plan/),
      ).toBeVisible();
      restoreMonitoring = await enableMonitoring(invited);
      await click("Refresh progress");
      await expect(invited.getByText("Attempt 1 · In progress")).toBeVisible();
      await expect(invited.getByText("Live updates connected")).toBeVisible({
        timeout: 12000,
      });
      await expect(invited.getByText("3 of 3 answered")).toBeVisible();
      await expect(invited.getByText(/Browser activity · [1-9]/)).toBeVisible();
      await dashboard.reload();
      await dashboard
        .getByRole("button", { name: /Induction review.*Webcam/i })
        .first()
        .click();
      await expect(dashboard.getByText("Live updates connected")).toBeVisible();
      const filters = dashboard.getByRole("group", {
        name: "Filter learner sessions",
      });
      await filters.getByRole("button", { name: /Not started/ }).click();
      await expect(dashboard.getByText(/No learners match/)).toBeVisible();
      await filters.getByRole("button", { name: /Needs review/ }).click();
      const learnerRow = dashboard.getByRole("button", {
        name: /Alex Morgan.*3 of 3 answered/,
      });
      await learnerRow.press("Enter");
      const session = dashboard.getByRole("region", {
        name: "Session for Alex Morgan",
      });
      await expect(session.getByText("Attempt 1 · In progress")).toBeVisible();
      await dashboard.getByLabel("Appearance").selectOption("light");
      await dashboard.screenshot({
        path: info.outputPath("monitoring.png"),
        fullPage: true,
      });
      await session.getByRole("button", { name: "Signal timeline" }).click();
      await expect(session.getByText("Attempt signals")).toBeVisible();
      await dashboard.setViewportSize({ width: 390, height: 844 });
      await dashboard.getByLabel("Appearance").selectOption("dark");
      expect(
        await dashboard.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await dashboard.evaluate(() => window.scrollTo(0, 0));
      await dashboard.screenshot({
        path: info.outputPath("monitoring-mobile.png"),
      });
      await dashboard.screenshot({
        path: info.outputPath("monitoring-roster.png"),
        fullPage: true,
      });
      await dashboard.close();
      await click("Monitoring alerts");
      const alerts = invited.getByRole("region", { name: "Monitoring alerts" });
      await alerts.getByLabel("Alert type").selectOption("fullscreenExit");
      await expect(
        alerts
          .getByRole("list")
          .getByText("Left fullscreen", { exact: true })
          .first(),
      ).toBeVisible();
      await alerts.getByRole("button", { name: "Mark read" }).first().click();
      await expect(
        alerts.getByText("Read", { exact: true }).first(),
      ).toBeVisible();
      await alerts.getByLabel("Unread only").check();
      await expect(alerts.getByText("Read", { exact: true })).toHaveCount(0);
      await alerts.getByLabel("Unread only").uncheck();
      await alerts.getByLabel("Alert type").selectOption("");
      await click("Signal timeline");
      const timeline = invited.getByRole("region", { name: "Signal timeline" });
      await timeline
        .getByRole("button", { name: "Review signal", exact: true })
        .first()
        .click();
      await timeline
        .getByLabel("Private review note")
        .fill("Check with learner");
      const reports = timeline.getByText("Window lost focus", { exact: true });
      const beforeBlur = await reports.count();
      // Simulate a real browser event, allowing the existing five-second coalescing window.
      await expect
        .poll(
          async () => {
            await student.evaluate(() =>
              window.dispatchEvent(new Event("blur")),
            );
            return reports.count();
          },
          { timeout: 14000, intervals: [1000] },
        )
        .toBeGreaterThan(beforeBlur);
      await expect(timeline.getByLabel("Private review note")).toHaveValue(
        "Check with learner",
      );
      await expect(
        alerts
          .getByRole("list")
          .getByText("Window lost focus", { exact: true })
          .first(),
      ).toBeVisible();
      await click("Save review");
      await expect(timeline.getByText("Check with learner")).toBeVisible();
      await click("Update review");
      await timeline.getByLabel("Review outcome").selectOption("technical");
      await timeline
        .getByLabel("Private review note")
        .fill("Browser was reloaded");
      await click("Save review");
      await expect(timeline.getByText("Browser was reloaded")).toBeVisible();
      await click("Review history");
      await expect(timeline.getByText("Check with learner")).toBeVisible();
      await click("Review history");
      await invited.screenshot({
        path: info.outputPath("signal-review.png"),
        fullPage: true,
      });
      await alerts.getByLabel("Alert type").selectOption("fullscreenExit");
      await progress.reconnect();
      await expect(
        alerts.getByText("Read", { exact: true }).first(),
      ).toBeVisible();
      await progress.watch(student, false);
      await invited.getByLabel("Appearance").selectOption("dark");
      await invited.setViewportSize({ width: 390, height: 844 });
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await invited.screenshot({
        path: info.outputPath("attempt-progress-mobile.png"),
        fullPage: true,
      });
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited.getByLabel("Appearance").selectOption("light");
      await invited
        .getByText("Attempt progress", { exact: true })
        .scrollIntoViewIfNeeded();
      await invited.screenshot({
        path: info.outputPath("attempt-progress.png"),
        fullPage: true,
      });
      await student.screenshot({ path: info.outputPath("schedule-exam.png") });
      await press("Exit exam");
      await expect(exit).toBeVisible();
      await student.screenshot({
        path: info.outputPath("schedule-exit-wide.png"),
      });
      await student.keyboard.press("Escape");
      await expect(exit).not.toBeVisible();
      await press("Submit exam");
      await expect(flagged).toBeEnabled();
      await student.screenshot({
        path: info.outputPath("schedule-review.png"),
      });
      await flagged.press("Enter");
      await expect(prompt).toHaveText(firstPrompt);
      await expect(room.getByText("Answer saved")).toBeVisible();
      await press("Remove flag");
      await expect(
        room.getByRole("button", { name: "Flag for review" }),
      ).toBeVisible();
      await room.getByText("Questions", { exact: true }).click();
      await room.getByRole("button", { name: "Question 3, answered" }).click();
      await press("Submit exam");
      // Lose the first successful response and recover from the persisted receipt.
      let lost = false;
      await student.route(attemptsPath, async (route) => {
        if (!lost && route.request().postDataJSON().action === "submit") {
          const response = await route.fetch();
          expect(response.ok()).toBe(true);
          const result = await response.json();
          expect(result.data).toMatchObject({
            state: "submitted",
            grading: "pending",
            release: "unreleased",
          });
          lost = true;
          return route.abort("failed");
        }
        return route.continue();
      });
      const account = await studentContext.newPage();
      const receiptFrames: string[] = [];
      account.on("websocket", (socket) =>
        socket.on("framereceived", (event) => {
          if (typeof event.payload === "string")
            receiptFrames.push(event.payload);
        }),
      );
      await account.goto("/account#notifications");
      await expect
        .poll(() => receiptFrames.some((frame) => frame.startsWith("40{")))
        .toBe(true);
      receiptFrames.length = 0;
      const remoteTab = await context.newPage();
      await remoteTab.goto("/workspace");
      const remote = await progress.watch(remoteTab);
      changes.length = 0;
      await press("Confirm submission");
      await expect.poll(() => lost).toBe(true);
      await expect.poll(() => changes).toContain('42["progress:changed"]');
      await remote.changed();
      await remoteTab.close();
      expect(changes.every((frame) => frame === '42["progress:changed"]')).toBe(
        true,
      );
      await room
        .getByRole("button", { name: "Retry", exact: true })
        .or(room.getByText("Submission received"))
        .waitFor();
      const retryReceipt = room.getByRole("button", {
        name: "Retry",
        exact: true,
      });
      if (await retryReceipt.isVisible()) await retryReceipt.click();
      await expect(room.getByText("Submission received")).toBeVisible();
      await student.unroute(attemptsPath);

      expect(
        await verificationLink(
          request,
          learnerEmail.trim(),
          "Exam submission received",
        ),
      ).toContain("/workspace/my-assessments/");

      await expect
        .poll(() => receiptFrames, { timeout: 22000 })
        .toContain('42["notices:changed"]');
      await expect(
        account
          .getByRole("region", { name: "Notifications" })
          .getByText(/Exam submission received/),
      ).toBeVisible({ timeout: 21000 });
      const webcamPage = await studentContext.newPage();
      const stillEnd = await checkWebcam(
        webcamPage,
        info.outputPath("camera-active.png"),
        png,
      );
      await webcamPage.close();

      await expect(invited.getByText("Attempt 1 · Submitted")).toBeVisible();
      await click("Refresh progress");
      const submissions = (filter: string) =>
        invited.waitForResponse((response) =>
          response.url().endsWith("/grading?filter=" + filter),
        );
      const allSubmissions = submissions("all");
      await click("Grading queue");
      expect((await allSubmissions).status()).toBe(200);
      const queue = invited.getByRole("region", { name: "Submission queue" });
      await expect(queue.getByText("Attempt 1", { exact: true })).toBeVisible();
      await queue.getByRole("button", { name: "Review submission" }).click();
      await expect(invited.getByText("1 awaiting marks")).toBeVisible();
      await expect(
        invited.getByRole("button", { name: "Publish result", exact: true }),
      ).toHaveCount(0);
      const sections = invited.getByLabel("Review section");
      const pendingFile = await sections
        .locator("option")
        .filter({ hasText: "Needs review" })
        .getAttribute("value");
      if (!pendingFile) throw Error("Missing file question");
      await sections.selectOption(pendingFile);
      await invited.getByLabel(/Awarded marks out of/).fill("1");
      await invited
        .getByLabel("Reason for change (private)")
        .fill("Plan reviewed");
      await click("Save mark");
      await expect(invited.getByText(/Highest finalized score/)).toBeVisible();
      await invited.getByLabel("Review section").selectOption("-1");
      await invited
        .getByLabel("Overall feedback", { exact: true })
        .fill("Clear responses");
      await invited
        .getByLabel("Reason for change (private)")
        .fill("Initial review");
      await click("Save overall feedback");
      await expect(
        invited.getByText("Grade saved. Results remain private."),
      ).toBeVisible();
      const reviewSize = invited.viewportSize();
      for (const appearance of ["light", "dark"]) {
        await invited.setViewportSize({ width: 1280, height: 850 });
        await invited.getByLabel("Appearance").selectOption(appearance);
        for (const width of [1280, 390]) {
          await invited.setViewportSize({ width, height: 850 });
          await invited.screenshot({
            path: info.outputPath("review-" + appearance + width + ".png"),
            fullPage: true,
          });
        }
      }
      if (reviewSize) await invited.setViewportSize(reviewSize);
      await invited.getByLabel("Appearance").selectOption("light");
      await click("Publish result");
      await click("Confirm publication");
      await expect(
        invited.getByText(/Changes to marks or feedback/),
      ).toBeVisible();
      const resultsTab = await studentContext.newPage();
      await resultsTab.goto("/workspace/results");
      await resultsTab
        .getByRole("button", { name: "View result", exact: true })
        .first()
        .click();
      await expect(resultsTab.getByText("Clear responses")).toBeVisible();
      await expect(resultsTab.getByText("Initial review")).toHaveCount(0);
      for (const appearance of ["light", "dark"]) {
        await resultsTab.setViewportSize({ width: 1280, height: 850 });
        await resultsTab.getByLabel("Appearance").selectOption(appearance);
        for (const width of [1280, 390]) {
          await resultsTab.setViewportSize({ width, height: 850 });
          await expect
            .poll(() =>
              resultsTab.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
            )
            .toBe(true);
          await resultsTab.screenshot({
            path: info.outputPath("result-" + appearance + width + ".png"),
            fullPage: true,
          });
        }
      }
      await checkDashboards(page, invited, student, info);
      const download = resultsTab.waitForEvent("download");
      await resultsTab.getByRole("button", { name: /Download result/ }).click();
      expect((await download).suggestedFilename()).toMatch(/\.txt$/);
      await resultsTab.close();
      await account
        .getByRole("button", { name: "Sign out", exact: true })
        .click();
      await expect(
        student.getByRole("heading", { name: "Check your session" }),
      ).toBeVisible();
      await expect(room).toHaveCount(0);
      await account.close();
      await click("Back to submissions");
      await click("Assignment analytics");
      const metricsPanel = invited.getByRole("region", {
        name: "Assignment analytics",
      });
      await expect(metricsPanel.getByText("1 of 1 submitted")).toBeVisible();
      await expect(metricsPanel.getByText("Score distribution")).toBeVisible();
      await invited.screenshot({
        path: info.outputPath("assignment-analytics.png"),
        fullPage: true,
      });
      await click("Assignment analytics");
      const reviewSubmissions = submissions("review");
      await queue.getByLabel("Grading status").selectOption("review");
      expect((await reviewSubmissions).status()).toBe(200);
      await expect(
        queue
          .getByText("No submissions", { exact: false })
          .or(queue.getByRole("listitem").first()),
      ).toBeVisible();
      await click("Grading queue");
      await click("Close assignment");
      await click("Confirm closure");
      await expect(invited.getByText("closed", { exact: true })).toBeVisible();
      // The cached list can still show the previous attempt as active.
      // Wait for the synthetic assignment's precise window before selecting.
      const endLabel = await invited.evaluate(
        (value) =>
          new Intl.DateTimeFormat(undefined, {
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(value)),
        stillEnd,
      );
      await click("All assignments");
      await invited
        .getByRole("button", { name: /Version 1 · 1 recipient.*active/i })
        .filter({ hasText: endLabel })
        .click();
      await click("Signal timeline");
      const stills = invited.getByRole("button", {
        name: "View private still",
        exact: true,
      });
      await expect(stills.nth(1)).toBeVisible();
      await invited.getByLabel("Appearance").selectOption("dark");
      const access = invited.waitForRequest(
        (request) =>
          request.method() === "POST" &&
          request.url().endsWith("/evidence-access"),
      );
      await stills.first().click();
      const still = invited.getByRole("img", {
        name: "Private still from this attempt",
      });
      await expect
        .poll(() => still.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBeGreaterThan(0);
      await still.scrollIntoViewIfNeeded();
      await invited.screenshot({
        path: info.outputPath("private-evidence.png"),
      });
      await invited.setViewportSize({ width: 390, height: 844 });
      await invited.getByLabel("Appearance").selectOption("light");
      await still.scrollIntoViewIfNeeded();
      await invited.screenshot({
        path: info.outputPath("private-evidence-mobile.png"),
      });
      await click("Hide image");
      await expect(still).toHaveCount(0);
      await checkRetention(invited, await access);
      await click("Close assignment");
      await click("Confirm closure");
      await expect(invited.getByText("closed", { exact: true })).toBeVisible();
      await studentContext.close();
      await checkPerformance(invited, page, info);
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited.getByLabel("Appearance").selectOption("light");
      await invited
        .getByRole("link", { name: "Assessments", exact: true })
        .first()
        .click();
      await click("Duplicate");
      await expect(invited.getByLabel("New assessment title")).toHaveValue(
        "Copy of Induction review",
      );
      await invited.getByLabel("New assessment title").fill("   ");
      await click("Create copy");
      await expect(
        invited.getByText("Enter a title for the new assessment."),
      ).toBeVisible();
      await click("Cancel");
      await click("Duplicate");
      await invited.getByLabel("New assessment title").fill("Practice edition");
      await invited.screenshot({
        path: info.outputPath("duplicate-assessment.png"),
        fullPage: true,
      });
      await invited.getByLabel("Appearance").selectOption("dark");
      await invited.setViewportSize({ width: 390, height: 844 });
      expect(
        await invited.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await invited.screenshot({
        path: info.outputPath("duplicate-mobile.png"),
        fullPage: true,
      });
      await click("Create copy");
      await expect(invited.getByLabel("Duration in minutes")).toHaveValue("45");
      await invited.setViewportSize({ width: 1280, height: 800 });
      await invited.getByLabel("Appearance").selectOption("light");
      await click("Back to drafts");
      const practice = invited
        .getByRole("listitem")
        .filter({ hasText: "Practice edition" });
      await expect(practice.getByText(/Revision 1/)).toBeVisible();
      await practice.getByRole("button", { name: "Questions" }).click();
      await expect(invited.getByLabel(/Accepted answers/)).toHaveValue(
        "Assembly point\nMeeting point",
      );
      await click("From question bank");
      await invited
        .getByRole("checkbox", { name: "Select Report blocked exits." })
        .check();
      await click("Add selected (1)");
      await expect(invited.getByLabel("Question prompt")).toHaveValue(
        "Report blocked exits.",
      );
      await click("From question bank");
      await click("Induction");
      await click("Draw from collection");
      await expect(
        invited.getByRole("heading", { name: "Question 5", exact: true }),
      ).toBeVisible();
      await click("Save questions");
      await expect(invited.getByText("Revision 2 · Saved")).toBeVisible();
      await click("Back to drafts");
      await expect(practice.getByText(/Revision 2/)).toBeVisible();
      const deletion = invited.waitForResponse(
        (r) =>
          r.request().method() === "DELETE" &&
          r.url().includes("/api/v1/assessments/"),
      );
      await practice.getByRole("button", { name: "Delete" }).click();
      await click("Confirm deletion");
      expect((await deletion).ok()).toBe(true);
      await expect(invited.getByText("Draft deleted.")).toBeVisible();
      await invited
        .getByRole("button", { name: "Archive", exact: true })
        .click();
      await invited.getByRole("button", { name: "Confirm archive" }).click();
      await expect(invited.getByText("Draft archived.")).toBeVisible();
      await invited.getByRole("button", { name: "View archive" }).click();
      await expect(invited.getByText("Induction review")).toBeVisible();
      await click("Version history");
      await expect(invited.getByText(/Version 2 · Read only/)).toBeVisible();
      await invited.goto("/workspace");
      const observer = await context.newPage();
      await observer.goto("/workspace");
      const switched = await progress.watch(observer);
      await invited
        .getByText("Create an organization", { exact: true })
        .click();
      await invited
        .getByLabel("Organization name")
        .fill("Independent Training");
      await invited
        .getByRole("button", { name: "Create Free workspace" })
        .click();
      await expect(
        invited.getByRole("heading", { name: "Independent Training" }),
      ).toBeVisible();
      await switched.revoked();
      await progress.watch(observer, false);
      await invited
        .getByLabel("Organization", { exact: true })
        .selectOption({ label: "North Training · instructor" });
      await invited.getByRole("button", { name: "Open workspace" }).click();
      await expect(
        invited.getByRole("heading", { name: "North Training" }),
      ).toBeVisible();
      await checkOversight(page, info);
      await page.goto("/workspace/members");
      await page.getByLabel("Search name or email").fill(guest);
      await page.getByRole("button", { name: "Apply filters" }).click();
      await expect(
        page.getByText("1 matching member", { exact: true }),
      ).toBeVisible();
      for (const appearance of ["dark", "light"]) {
        await page.getByLabel("Appearance").selectOption(appearance);
        await expect(page.locator("html")).toHaveClass(new RegExp(appearance));
        await page.screenshot({
          path: test.info().outputPath("members-" + appearance + ".png"),
          fullPage: true,
        });
      }
      await page
        .getByRole("link", { name: "Training Instructor", exact: true })
        .click();
      const suspended = await progress.watch(observer);
      for (const name of ["Suspend member", "Reactivate member"]) {
        await page.getByRole("button", { name, exact: true }).click();
        await page
          .getByRole("dialog")
          .getByRole("button", { name: "Confirm change" })
          .click();
        if (name === "Suspend member") {
          await suspended.revoked();
          await progress.watch(observer, false);
        } else {
          await expect(
            page.getByText("Instructor · Active", { exact: true }),
          ).toBeVisible();
        }
      }
      const demoted = await progress.watch(observer);
      await page.getByLabel("Organization role").selectOption("learner");
      await page.getByRole("button", { name: "Review role change" }).click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Confirm change" })
        .click();
      await expect(
        page.getByText("Learner · Active", { exact: true }),
      ).toBeVisible();
      await demoted.revoked();
      await progress.watch(observer, false);
      await observer.close();
      await page
        .getByRole("button", { name: "Suspend member", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Confirm change" })
        .click();
      await expect(
        page.getByText("Learner · Suspended", { exact: true }),
      ).toBeVisible();
      expect(
        (await invited.request.get("/api/v1/identity/workspace")).status(),
      ).toBe(403);
      await page
        .getByRole("button", { name: "Reactivate member", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Confirm change" })
        .click();
      await expect(
        page.getByText("Learner · Active", { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Remove member", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await expect(
        page.getByText("Learner · Active", { exact: true }),
      ).toBeVisible();
      await page
        .getByRole("button", { name: "Remove member", exact: true })
        .click();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Confirm change" })
        .click();
      await expect(
        page.getByText("Learner · Removed", { exact: true }),
      ).toBeVisible();
      expect(
        (await invited.request.get("/api/v1/identity/workspace")).status(),
      ).toBe(403);
      await invited.goto("/workspace");
      await invited
        .getByLabel("Organization", { exact: true })
        .selectOption({ label: "Independent Training · admin" });
      await invited.getByRole("button", { name: "Open workspace" }).click();
      await expect(
        invited.getByRole("heading", { name: "Independent Training" }),
      ).toBeVisible();
    } finally {
      await context.close();
      await restoreMonitoring?.();
    }
    await page.goto("/account");
    const factor = page.locator('[data-slot="card"]').filter({
      has: page.getByRole("heading", { name: "Two-factor authentication" }),
    });
    await factor.getByLabel("Current password").fill(password);
    await factor.getByRole("button", { name: "Set up authenticator" }).click();
    const secret = await factor.locator("code").first().innerText();
    const backup = await factor.locator("li code").first().innerText();
    await factor
      .getByLabel("Authenticator code")
      .fill(authenticatorCode(secret));
    await factor.getByRole("button", { name: "Verify authenticator" }).click();
    await expect(page).toHaveURL(/\/workspace$/);
    await page.getByRole("button", { name: "Require admin 2FA" }).click();
    await expect(
      page.getByText("Administrator two-factor authentication is required."),
    ).toBeVisible();
    await page.goto("/account");
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.getByLabel("Email address").fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await submitAuth(page, "sign-in");
    await expect(page).toHaveURL(/\/challenge$/);
    await page.getByRole("button", { name: "Use a recovery code" }).click();
    await page.getByLabel("Recovery code").fill(backup);
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace$/);
    await checkPlatform(page, info, email);
  }
  if (info.project.name === "mobile") {
    await page.goto("/workspace/members");
    await expect(
      page.getByRole("link", { name: "Training Admin", exact: true }),
    ).toBeVisible();
    for (const appearance of ["dark", "light"]) {
      await page.getByLabel("Appearance").selectOption(appearance);
      await expect(page.locator("html")).toHaveClass(new RegExp(appearance));
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: test.info().outputPath("members-" + appearance + ".png"),
        fullPage: true,
      });
    }
    await page
      .getByRole("link", { name: "Training Admin", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Remove member", exact: true })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm change" })
      .click();
    await expect(page.getByRole("dialog").getByRole("alert")).toHaveText(
      "Keep at least one active administrator.",
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Cancel", exact: true })
      .click();
  }
  await page.goto("/account");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/forgot-password");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await page.goto(
    await verificationLink(request, email, "Reset your Proctara password"),
  );
  await page.getByLabel("New password").fill("Renewed-" + randomUUID());
  await page.getByRole("button", { name: "Reset password" }).click();
  await expect(page).toHaveURL(/\/login$/);
});
