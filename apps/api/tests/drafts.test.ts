import { checkExports } from "./exports.js";
import { activity } from "../src/assignments/activity.js";
import { performance as performanceReport } from "../src/assignments/performance.js";
import { reportQuery } from "@proctara/contracts";
import { analytics } from "../src/assignments/analytics.js";
import { reviewSubmission } from "../src/assignments/submission-review.js";
import { gradingQueue } from "../src/assignments/grading-queue.js";
import { gradeSubmission } from "../src/assignments/grading.js";
import { concurrentExams } from "./concurrent-exams.js";
import { duringRefresh } from "./monitoring-overlap.js";
import { monitor, liveAssignments } from "../src/assignments/service.js";
import {
  cameraDecision,
  cameraRequest,
} from "../src/assignments/alternatives.js";
import { alerts, markAlertRead } from "../src/assignments/alerts.js";
import { alertQuery } from "@proctara/contracts";
import {
  timeline as signalPage,
  reviewSignal,
  history as signalNotes,
} from "../src/assignments/signal-reviews.js";
import { reviewSignalInput } from "@proctara/contracts";
import { reportBrowser } from "../src/assignments/browser.js";
import { browserControls } from "@proctara/contracts";
import {
  mine,
  instructions as learnerView,
} from "../src/assignments/learner.js";
import { exam } from "../src/assignments/exam.js";
import { progressRoom } from "../src/assignments/live.js";
import { submissionMessage } from "../src/assignments/submissions.js";
import {
  dispatch,
  expireAttempts,
  dispatchReceipt,
  reconcileReceipts,
} from "../src/assignments/worker.js";
import { currentMessage } from "../src/assignments/messages.js";
import { candidates, editAssignment } from "../src/assignments/edits.js";
import { history, version, publish } from "../src/assessments/versions.js";
import {
  bankInput,
  changeBank,
  readBank,
  listBank,
  selectBank,
  importBank,
} from "../src/assessments/bank.js";
import { readFileSync } from "node:fs";
import { listOversight } from "../src/assessments/oversight.js";
import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { publishResult, reconcileResults } from "../src/assignments/release.js";
import { result as viewResult, results } from "../src/assignments/results.js";
import {
  accommodate,
  defaults,
  review as preview,
  schedule,
  stop,
  detail,
} from "../src/assignments/service.js";
import { assignmentInput, draftEdit } from "@proctara/contracts";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision, changeMember } from "../src/identity/tenancy.js";
import { removeMember } from "../src/identity/members.js";
import {
  createDraft,
  duplicateDraft,
  changeDraft,
  listDrafts,
  readQuestions,
} from "../src/assessments/drafts.js";

test("drafts serialize quota, ownership and stale edits across membership changes", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services.");
  const deps = services(env),
    db = deps.db;
  try {
    async function account() {
      const id = randomUUID();
      await db.user.create({
        data: {
          id,
          email: id + "@example.test",
          name: "Draft fixture",
          emailVerified: true,
        },
      });
      await db.session.create({
        data: {
          id,
          userId: id,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      return principal(db, id);
    }
    const creator = await account();
    const org = await db.$transaction((tx) =>
      provision(tx, creator, "Draft testing", randomUUID()),
    );
    const admin = await principal(db, creator.id);
    const plan = await db.plan.create({
      data: { id: randomUUID(), assessmentLimit: 1 },
    });
    await db.organization.update({
      where: { id: org.id },
      data: {
        planId: plan.id,
        defaultDurationMinutes: 35,
        defaultAttempts: 3,
        defaultReleasePolicy: "scheduled",
        defaultShuffle: true,
      },
    });
    async function join(role: "instructor" | "learner") {
      const user = await account();
      const membership = await db.membership.create({
        data: { organizationId: org.id, userId: user.user.id, role },
      });
      await db.session.update({
        where: { id: user.id },
        data: { activeOrganizationId: org.id },
      });
      return { actor: await principal(db, user.id), id: membership.id };
    }
    const first = await join("instructor"),
      second = await join("instructor"),
      learner = await join("learner");
    for (const actor of [admin, learner.actor]) {
      await expect(
        db.$transaction((tx) => createDraft(tx, actor, "Blocked")),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    }
    const bankEntry = bankInput.parse({
      collection: "Safety",
      topic: "Orientation",
      difficulty: "easy",
      question: {
        type: "boolean",
        prompt: "Exits must be clear.",
        correct: true,
        required: true,
        marks: 1,
      },
    });
    await db.plan.update({ where: { id: plan.id }, data: { bankLimit: 1 } });
    const create = () =>
      db.$transaction((tx) =>
        changeBank(tx, first.actor, { kind: "create", input: bankEntry }),
      );
    const raceBank = await Promise.allSettled([create(), create()]);
    expect(raceBank.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(raceBank.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "BANK_LIMIT" },
    });
    const page = await db.$transaction((tx) =>
      listBank(tx, first.actor, {
        archived: "false",
        q: "EXITS",
        topic: "orient",
        difficulty: "easy",
        collection: "Safety",
        type: "boolean",
      }),
    );
    expect(page.collections).toEqual(["Safety"]);
    const bank = page.items[0];
    if (!bank) throw Error("Missing question");
    expect(bank).not.toHaveProperty("question");
    for (const actor of [
      second.actor,
      admin,
      learner.actor,
      { ...first.actor, activeOrganizationId: randomUUID() },
    ]) {
      await expect(
        db.$transaction((tx) => readBank(tx, actor, bank.id)),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      await expect(
        db.$transaction((tx) => selectBank(tx, actor, { ids: [bank.id] })),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      await expect(
        db.$transaction((tx) =>
          changeBank(tx, actor, {
            kind: "archive",
            id: bank.id,
            input: { revision: 1 },
          }),
        ),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    }
    const selected = await db.$transaction((tx) =>
      selectBank(tx, first.actor, { ids: [bank.id] }),
    );
    const csv = readFileSync(
      new URL("../../web/public/question-bank.csv", import.meta.url),
      "utf8",
    );
    const batch = (confirm: boolean, text = csv) =>
      db.$transaction((tx) =>
        importBank(tx, first.actor, { confirm, csv: text }),
      );
    await expect(batch(true)).rejects.toMatchObject({
      code: "IMPORT_UNAVAILABLE",
    });
    await db.plan.update({
      where: { id: plan.id },
      data: { bankImports: true, bankLimit: 6 },
    });
    await expect(batch(false)).resolves.toMatchObject({
      created: 0,
      errors: [],
    });
    await expect(
      batch(true, csv.replace("Timetable,1", "Timetable,9")),
    ).resolves.toMatchObject({ created: 0, errors: [{ row: 2 }] });
    expect(
      await db.bankQuestion.count({ where: { organizationId: org.id } }),
    ).toBe(1);
    // Two confirmations race for the last five places. No partial import or
    // additional usage is allowed when the losing request is retried.
    const imports = await Promise.allSettled([batch(true), batch(true)]);
    expect(imports.find((r) => r.status === "fulfilled")).toMatchObject({
      value: { created: 5 },
    });
    expect(imports.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "BANK_LIMIT" },
    });
    await expect(batch(true)).rejects.toMatchObject({ code: "BANK_LIMIT" });
    expect(
      await db.bankQuestion.count({ where: { organizationId: org.id } }),
    ).toBe(6);
    const sample = await db.$transaction((tx) =>
      selectBank(tx, first.actor, { collection: "Induction", count: 5 }),
    );
    expect(new Set(sample.questions.map((q) => q.prompt)).size).toBe(5);
    await expect(
      db.$transaction((tx) =>
        selectBank(tx, first.actor, { collection: "Induction", count: 6 }),
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_QUESTIONS" });
    await db.$transaction((tx) =>
      changeBank(tx, first.actor, {
        kind: "edit",
        id: bank.id,
        input: {
          ...bankEntry,
          question: { ...bankEntry.question, prompt: "Changed" },
          revision: 1,
        },
      }),
    );
    expect(selected.questions[0]?.prompt).toBe("Exits must be clear.");
    await expect(
      db.$transaction((tx) =>
        changeBank(tx, first.actor, {
          kind: "archive",
          id: bank.id,
          input: { revision: 1 },
        }),
      ),
    ).rejects.toMatchObject({ code: "STALE_QUESTION" });
    await db.$transaction((tx) =>
      changeBank(tx, first.actor, {
        kind: "archive",
        id: bank.id,
        input: { revision: 2 },
      }),
    );
    await expect(
      db.$transaction((tx) => selectBank(tx, first.actor, { ids: [bank.id] })),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const attempts = await Promise.allSettled(
      [1, 2].map((n) =>
        db.$transaction((tx) => createDraft(tx, first.actor, "Exam " + n)),
      ),
    );
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    expect(attempts.find((a) => a.status === "rejected")).toMatchObject({
      reason: { code: "ASSESSMENT_LIMIT" },
    });
    const [draft] = (
      await db.$transaction((tx) =>
        listDrafts(tx, first.actor, { archived: "false", q: "exam" }),
      )
    ).items;
    if (!draft) throw Error("Expected one draft");
    expect(draft).toMatchObject({
      durationMinutes: 35,
      shuffleQuestions: true,
      shuffleOptions: true,
      revision: 1,
    });
    const id = draft.id;
    const other = await account();
    const foreign = await db.$transaction((tx) =>
      provision(tx, other, "Other tenant", randomUUID()),
    );
    await db.membership.create({
      data: {
        organizationId: foreign.id,
        userId: first.actor.user.id,
        role: "instructor",
      },
    });
    await expect(
      db.assessmentDraft.create({
        data: {
          organizationId: foreign.id,
          ownerId: first.id,
          title: "Invalid",
          durationMinutes: 10,
          shuffleQuestions: false,
          shuffleOptions: false,
        },
      }),
    ).rejects.toMatchObject({ code: "P2003" });
    for (const other of [
      admin,
      learner.actor,
      second.actor,
      { ...first.actor, activeOrganizationId: foreign.id },
    ]) {
      await expect(
        db.$transaction((tx) => readQuestions(tx, other, id)),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    }
    for (const actor of [
      second.actor,
      { ...first.actor, activeOrganizationId: foreign.id },
    ]) {
      expect(
        (
          await db.$transaction((tx) =>
            listDrafts(tx, actor, { archived: "false" }),
          )
        ).items,
      ).toHaveLength(0);
      await expect(
        db.$transaction((tx) =>
          changeDraft(tx, actor, id, { action: "delete", revision: 1 }),
        ),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    }
    const input = {
      title: "Updated",
      revision: 1,
      durationMinutes: 45,
      passingPercent: 65,
      shuffleOptions: false,
      shuffleQuestions: true,
      instructions: "Read carefully",
    };
    expect(draftEdit.safeParse({ ...input, ownerId: second.id }).success).toBe(
      false,
    );
    expect(draftEdit.safeParse({ ...input, durationMinutes: 0 }).success).toBe(
      false,
    );
    const edits = await Promise.allSettled(
      [1, 2].map(() =>
        db.$transaction((tx) =>
          changeDraft(tx, first.actor, id, { action: "edit", input }),
        ),
      ),
    );
    expect(edits.find((a) => a.status === "rejected")).toMatchObject({
      reason: { code: "STALE_DRAFT" },
    });
    await expect(
      db.$transaction((tx) =>
        changeMember(tx, admin, first.id, { role: "admin" }),
      ),
    ).rejects.toMatchObject({ code: "ACTIVE_ASSESSMENTS" });
    await db.$transaction((tx) =>
      changeMember(tx, admin, first.id, { active: false }),
    );
    await expect(
      db.$transaction((tx) => removeMember(tx, admin, first.id)),
    ).rejects.toMatchObject({ code: "ACTIVE_ASSESSMENTS" });
    await expect(
      db.$transaction((tx) =>
        listDrafts(tx, first.actor, { archived: "false" }),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.$transaction((tx) =>
      changeMember(tx, admin, first.id, { active: true }),
    );
    await db.$transaction((tx) =>
      changeDraft(tx, first.actor, id, { action: "archive", revision: 2 }),
    );
    await expect(
      db.$transaction((tx) =>
        changeDraft(tx, first.actor, id, { action: "delete", revision: 3 }),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.$transaction((tx) => removeMember(tx, admin, first.id));
    expect(
      await db.assessmentDraft.findUnique({ where: { id } }),
    ).toMatchObject({ ownerId: first.id, revision: 3, title: "Updated" });
    expect(
      await db.auditEvent.count({
        where: { organizationId: org.id, targetId: id },
      }),
    ).toBe(3);
    const disposable = await db.$transaction((tx) =>
      createDraft(tx, second.actor, "Disposable"),
    );
    const publishRevision = (revision: number) =>
      db.$transaction((tx) =>
        publish(tx, second.actor, disposable.id, revision),
      );
    await expect(publishRevision(1)).rejects.toMatchObject({
      code: "INVALID_ASSESSMENT",
    });
    const inputSheet = {
      revision: 1,
      questions: [
        {
          type: "boolean" as const,
          prompt: "Is it true?",
          correct: false,
          required: true,
          marks: 2,
        },
      ],
    };
    const save = (actor: typeof first.actor) =>
      db.$transaction((tx) =>
        changeDraft(tx, actor, disposable.id, {
          action: "questions",
          input: inputSheet,
        }),
      );
    const read = (actor: typeof first.actor) =>
      db.$transaction((tx) => readQuestions(tx, actor, disposable.id));
    await expect(read(first.actor)).rejects.toMatchObject({ status: 403 });
    await expect(save(first.actor)).rejects.toMatchObject({ status: 403 });
    await expect(save(second.actor)).resolves.not.toHaveProperty("questions");
    await expect(save(second.actor)).rejects.toMatchObject({
      code: "STALE_DRAFT",
    });
    await expect(read(second.actor)).resolves.toMatchObject({
      ...inputSheet,
      revision: 2,
    });
    const active = await db.$transaction((tx) =>
      listDrafts(tx, second.actor, { archived: "false" }),
    );
    expect(active.items[0]).not.toHaveProperty("questions");
    await expect(publishRevision(1)).rejects.toMatchObject({
      code: "STALE_DRAFT",
    });
    const [v1, retry] = await Promise.all([
      publishRevision(2),
      publishRevision(2),
    ]);
    expect(retry).toEqual(v1);
    expect(v1).toMatchObject({
      number: 1,
      revision: 2,
      totalMarks: 2,
      questionCount: 1,
    });
    expect(v1).not.toHaveProperty("questions");
    expect(
      await db.auditEvent.count({
        where: { targetId: v1.id, action: "assessment.published" },
      }),
    ).toBe(1);
    for (const actor of [
      admin,
      learner.actor,
      first.actor,
      { ...second.actor, activeOrganizationId: foreign.id },
    ]) {
      await expect(
        db.$transaction((tx) => publish(tx, actor, disposable.id, 2)),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      await expect(
        db.$transaction((tx) => version(tx, actor, disposable.id, v1.id)),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
      await expect(
        db.$transaction((tx) => history(tx, actor, disposable.id)),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    }
    await expect(
      db.assessmentVersion.update({
        where: { id: v1.id },
        data: { totalMarks: 5 },
      }),
    ).rejects.toThrow(/immutable/);
    await expect(
      db.assessmentVersion.delete({ where: { id: v1.id } }),
    ).rejects.toThrow(/immutable/);
    await expect(
      db.$transaction((tx) =>
        changeDraft(tx, second.actor, disposable.id, {
          action: "delete",
          revision: 2,
        }),
      ),
    ).rejects.toMatchObject({ code: "PUBLISHED_ASSESSMENT" });
    await db.$transaction((tx) =>
      changeDraft(tx, second.actor, disposable.id, {
        action: "edit",
        input: { ...input, revision: 2, title: "Revised" },
      }),
    );
    await db.$transaction((tx) =>
      changeDraft(tx, second.actor, disposable.id, {
        action: "questions",
        input: {
          revision: 3,
          questions: [
            {
              type: "boolean",
              correct: true,
              prompt: "Updated",
              required: true,
              marks: 5,
            },
          ],
        },
      }),
    );
    const v2 = await publishRevision(4);
    for (const [id, passingPercent] of [
      [v1.id, null],
      [v2.id, 65],
    ] as const) {
      const published = await db.$transaction((tx) =>
        version(tx, second.actor, disposable.id, id),
      );
      expect(published.settings.passingPercent).toBe(passingPercent);
    }
    const review = (
      actor: typeof admin,
      status: "published" | "archived" | "draft" | "all",
    ) =>
      db.$transaction((tx) =>
        listOversight(tx, actor, { status, q: "revised" }),
      );
    for (const actor of [
      second.actor,
      learner.actor,
      { ...admin, activeOrganizationId: foreign.id },
    ]) {
      await expect(review(actor, "all")).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    }
    await expect(review(admin, "published")).resolves.toEqual({
      items: [
        {
          id: disposable.id,
          title: "Revised",
          instructor: "Draft fixture",
          status: "published",
          latest: { number: 2, publishedAt: v2.publishedAt, questionCount: 1 },
        },
      ],
      next: null,
    });
    await expect(review(admin, "draft")).resolves.toEqual({
      items: [],
      next: null,
    });
    expect(v2).toMatchObject({ number: 2, totalMarks: 5 });
    const copy = (revision: number, actor = second.actor) =>
      db.$transaction((tx) =>
        duplicateDraft(tx, actor, disposable.id, {
          title: "Independent copy",
          revision,
        }),
      );
    for (const actor of [
      first.actor,
      admin,
      learner.actor,
      { ...second.actor, activeOrganizationId: foreign.id },
    ]) {
      await expect(copy(4, actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    }
    await expect(copy(3)).rejects.toMatchObject({ code: "STALE_DRAFT" });
    await expect(copy(4)).rejects.toMatchObject({ code: "ASSESSMENT_LIMIT" });
    await db.plan.update({
      where: { id: plan.id },
      data: { assessmentLimit: 2 },
    });
    const copies = await Promise.allSettled([copy(4), copy(4)]);
    expect(copies.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(copies.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "ASSESSMENT_LIMIT" },
    });
    const result = copies.find((r) => r.status === "fulfilled");
    if (!result) throw Error("Missing duplicate");
    const duplicate = result.value;
    expect(duplicate).toMatchObject({
      title: "Independent copy",
      revision: 1,
      versions: [],
      durationMinutes: input.durationMinutes,
      instructions: input.instructions,
      passingPercent: input.passingPercent,
      shuffleQuestions: input.shuffleQuestions,
      shuffleOptions: input.shuffleOptions,
    });
    expect(duplicate).not.toHaveProperty("questions");
    expect(duplicate.id).not.toBe(disposable.id);
    expect(
      await db.auditEvent.count({
        where: { action: "assessment.duplicated", targetId: duplicate.id },
      }),
    ).toBe(1);
    await expect(
      db.$transaction((tx) => readQuestions(tx, second.actor, duplicate.id)),
    ).resolves.toMatchObject({
      questions: [{ prompt: "Updated", correct: true, marks: 5 }],
    });
    await db.$transaction((tx) =>
      changeDraft(tx, second.actor, duplicate.id, {
        action: "questions",
        input: { revision: 1, questions: [] },
      }),
    );
    await expect(read(second.actor)).resolves.toMatchObject({
      questions: [{ prompt: "Updated", correct: true }],
    });
    await db.$transaction((tx) =>
      changeDraft(tx, second.actor, duplicate.id, {
        action: "delete",
        revision: 2,
      }),
    );
    await db.plan.update({
      where: { id: plan.id },
      data: { assessmentLimit: 1 },
    });
    const cohort = await db.cohort.create({
      data: { organizationId: org.id, name: "Induction", description: "" },
    });
    const enroll = (membershipId: string) =>
      db.cohortMember.create({
        data: { organizationId: org.id, cohortId: cohort.id, membershipId },
      });
    await enroll(learner.id);
    const delivery = assignmentInput.parse({
      id: randomUUID(),
      versionId: v1.id,
      reminderMinutes: 15,
      startsAt: new Date(Date.now() + 1200000).toISOString(),
      endsAt: new Date(Date.now() + 3600000).toISOString(),
      attemptLimit: 1,
      instructions: "",
      security: "standard",
      navigation: "forward",
      release: "manual",
      releaseAt: null,
      learners: [learner.id],
      cohorts: [cohort.id],
      everyone: false,
    });
    expect(
      assignmentInput.safeParse({ ...delivery, startsAt: delivery.endsAt })
        .success,
    ).toBe(false);
    expect(
      assignmentInput.safeParse({ ...delivery, release: "scheduled" }).success,
    ).toBe(false);
    expect(
      assignmentInput.safeParse({ ...delivery, reminderMinutes: 16 }).success,
    ).toBe(false);
    const inspect = (actor = second.actor, input = delivery) =>
      db.$transaction((tx) => preview(tx, actor, { input }));
    await db.plan.update({
      where: { id: plan.id },
      data: { capabilities: [] },
    });
    await expect(inspect()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.plan.update({
      where: { id: plan.id },
      data: { capabilities: ["cohortManagement"] },
    });
    const unrelatedInstructor = await join("instructor");
    for (const actor of [
      admin,
      learner.actor,
      { ...second.actor, activeOrganizationId: foreign.id },
      unrelatedInstructor.actor,
    ]) {
      await expect(inspect(actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    }
    await expect(
      inspect(second.actor, { ...delivery, learners: [second.id] }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const before = await inspect();
    expect(before).toMatchObject({ number: 1, count: 1 });
    expect(before).not.toHaveProperty("questions");
    const confirm = (hash: string) =>
      db.$transaction((tx) =>
        schedule(tx, second.actor, { input: delivery, hash }),
      );
    const otherLearner = await join("learner");
    await enroll(otherLearner.id);
    await expect(confirm(before.hash)).rejects.toMatchObject({
      code: "ROSTER_CHANGED",
    });
    const reviewed = await inspect();
    expect(reviewed.count).toBe(2);
    const saved = await Promise.all([
      confirm(reviewed.hash),
      confirm(reviewed.hash),
    ]);
    expect(saved[0]).toEqual(saved[1]);
    expect(saved[0]).toMatchObject({
      status: "scheduled",
      number: 1,
      count: 2,
    });
    const target = { assignmentId: delivery.id, membershipId: learner.id };
    const event = (kind: string) =>
      db.assignmentMessage.findFirstOrThrow({ where: { ...target, kind } });
    expect(
      await db.assignmentMessage.count({
        where: { assignmentId: delivery.id },
      }),
    ).toBe(6);
    const start = await event("start");
    expect(start.dueAt.getTime()).toBe(Date.parse(delivery.startsAt) - 900000);
    expect(await dispatch(db, env, start.id)).toBe(false);
    const userId = learner.actor.user.id;
    await db.user.update({
      where: { id: userId },
      data: { optionalNotices: false },
    });
    await db.assignmentMessage.update({
      where: { id: start.id },
      data: { dueAt: new Date(0) },
    });
    expect(await dispatch(db, env, start.id)).toBe(false);
    const assigned = await event("assigned");
    expect(
      (
        await Promise.all([
          dispatch(db, env, assigned.id),
          dispatch(db, env, assigned.id),
        ])
      ).sort(),
    ).toEqual([false, true]);
    expect(
      await db.notice.count({
        where: { userId, message: { startsWith: "New assignment" } },
      }),
    ).toBe(1);
    const scheduledMessage = await currentMessage(db, assigned.id);
    expect(scheduledMessage?.text).toContain("Disposable");
    expect(scheduledMessage?.text).not.toContain("Updated");
    await db.user.update({
      where: { id: userId },
      data: { optionalNotices: true },
    });
    const deadlineNotice = await event("deadline");
    await db.assignmentMessage.update({
      where: { id: deadlineNotice.id },
      data: { dueAt: new Date(0) },
    });
    expect(await dispatch(db, env, deadlineNotice.id)).toBe(true);
    expect(
      await db.notice.count({
        where: { userId, message: { startsWith: "Assignment due soon" } },
      }),
    ).toBe(1);
    await db.cohortMember.deleteMany({ where: { cohortId: cohort.id } });
    expect(
      (await db.$transaction((tx) => detail(tx, second.actor, delivery.id, {})))
        .items,
    ).toMatchObject(reviewed.items);
    const adjustment = {
      membershipId: learner.id,
      revision: 0,
      extraMinutes: 15,
      deadline: new Date(Date.parse(delivery.endsAt) + 3600000).toISOString(),
    };
    const adjust = (
      input = adjustment,
      actor = second.actor,
      assignmentId = delivery.id,
    ) => db.$transaction((tx) => accommodate(tx, actor, assignmentId, input));
    for (const actor of [
      admin,
      learner.actor,
      { ...second.actor, activeOrganizationId: foreign.id },
    ])
      await expect(adjust(adjustment, actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    await expect(
      adjust({ ...adjustment, membershipId: second.id }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const editsTiming = await Promise.allSettled([
      adjust(),
      adjust({ ...adjustment, extraMinutes: 20 }),
    ]);
    expect(editsTiming.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(editsTiming.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "STALE_ACCOMMODATION" },
    });
    expect(await currentMessage(db, assigned.id)).toBeUndefined();
    expect((await event("deadline")).dueAt.getTime()).toBe(
      Date.parse(adjustment.deadline) - 900000,
    );
    const amended = await db.$transaction((tx) =>
      detail(tx, second.actor, delivery.id, {}),
    );
    expect(amended.assignment).toMatchObject({
      endsAt: delivery.endsAt,
      extendedUntil: adjustment.deadline,
    });
    expect(amended.items.find((r) => r.id !== learner.id)?.timing).toEqual({
      revision: 0,
      extraMinutes: 0,
      deadline: delivery.endsAt,
    });
    await expect(
      adjust({ ...adjustment, revision: 1, extraMinutes: 1 }),
    ).rejects.toMatchObject({ code: "TIME_REDUCTION" });
    const increase = { ...adjustment, revision: 1, extraMinutes: 30 };
    await expect(adjust(increase)).resolves.toMatchObject({ revision: 2 });
    await expect(adjust(increase)).resolves.toMatchObject({ revision: 2 });
    const viewAssignment = (actor = learner.actor) =>
      db.$transaction((tx) => learnerView(tx, actor, delivery.id));
    const listPersonal = (
      window: "upcoming" | "available" | "past",
      actor = learner.actor,
    ) => db.$transaction((tx) => mine(tx, actor, { window }));
    for (const actor of [
      admin,
      second.actor,
      { ...learner.actor, activeOrganizationId: foreign.id },
    ]) {
      await expect(viewAssignment(actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(listPersonal("upcoming", actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    }
    const overview = (actor: typeof admin) =>
      db.$transaction((tx) => activity(tx, actor));
    await expect(
      overview({ ...learner.actor, activeOrganizationId: foreign.id }),
    ).rejects.toMatchObject({ status: 403 });
    expect((await overview(learner.actor)).schedule).toMatchObject([
      {
        id: delivery.id,
        state: "upcoming",
        versionNumber: 1,
        security: null,
        startsAt: delivery.startsAt,
        deadline: adjustment.deadline,
      },
    ]);
    expect((await overview(otherLearner.actor)).schedule).toMatchObject([
      { id: delivery.id, deadline: delivery.endsAt },
    ]);
    const personal = await viewAssignment();
    expect(personal).toMatchObject({
      window: "upcoming",
      versionNumber: 1,
      title: "Disposable",
      deadline: adjustment.deadline,
    });
    expect(Object.keys(personal).sort()).toEqual(
      [
        "id",
        "title",
        "versionNumber",
        "startsAt",
        "deadline",
        "durationMinutes",
        "attemptLimit",
        "current",
        "used",
        "receipt",
        "window",
        "instructions",
        "assessmentInstructions",
        "navigation",
        "security",
        "browserControls",
        "serverTime",
      ].sort(),
    );
    const regular = await viewAssignment(otherLearner.actor);
    expect(personal.durationMinutes).toBe(regular.durationMinutes + 30);
    expect(regular.deadline).toBe(delivery.endsAt);
    expect((await listPersonal("upcoming")).items).toMatchObject([
      { id: delivery.id, deadline: adjustment.deadline },
    ]);
    // Simulate the regular deadline passing while one learner still has an extension.
    await db.assignment.update({
      where: { id: delivery.id },
      data: {
        startsAt: new Date(Date.now() - 60000),
        endsAt: new Date(Date.now() - 1000),
      },
    });
    expect((await overview(learner.actor)).schedule).toMatchObject([
      { id: delivery.id, state: "open", deadline: adjustment.deadline },
    ]);
    expect((await overview(otherLearner.actor)).schedule).toEqual([]);
    expect((await listPersonal("available")).items).toMatchObject([
      { id: delivery.id, window: "available" },
    ]);
    expect(
      (await listPersonal("past", otherLearner.actor)).items,
    ).toMatchObject([{ id: delivery.id, window: "closed" }]);
    expect(
      (await listPersonal("available", otherLearner.actor)).items,
    ).toHaveLength(0);
    await db.assignment.update({
      where: { id: delivery.id },
      data: { startsAt: delivery.startsAt, endsAt: delivery.endsAt },
    });
    const drop = {
      action: "remove" as const,
      revision: 2,
      membershipId: learner.id,
    };
    const applyEdit = (
      input: Parameters<typeof editAssignment>[3],
      actor = second.actor,
      id = delivery.id,
    ) => db.$transaction((tx) => editAssignment(tx, actor, id, input));
    for (const actor of [
      admin,
      learner.actor,
      { ...second.actor, activeOrganizationId: foreign.id },
    ])
      await expect(applyEdit(drop, actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    const removals = await Promise.allSettled([
      applyEdit(drop),
      applyEdit(drop),
    ]);
    expect(removals.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "STALE_ASSIGNMENT" },
    });
    expect(removals.find((r) => r.status === "fulfilled")).toMatchObject({
      value: { count: 1, extendedUntil: null },
    });
    await expect(adjust(increase)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(applyEdit({ ...drop, revision: 3 })).rejects.toMatchObject({
      code: "EDIT_CONFLICT",
    });
    await expect(viewAssignment()).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    expect((await listPersonal("upcoming")).items).toHaveLength(0);
    expect((await event("removed")).kind).toBe("removed");
    expect(await db.assignmentMessage.count({ where: target })).toBe(1);
    const options = await db.$transaction((tx) =>
      candidates(tx, second.actor, delivery.id, {}),
    );
    expect(options.items.map((x) => x.id)).toEqual([learner.id]);
    const addBack = {
      action: "add" as const,
      revision: 3,
      learners: [learner.id],
    };
    await expect(
      applyEdit({ ...addBack, learners: [learner.id, second.id] }),
    ).rejects.toMatchObject({ code: "EDIT_CONFLICT" });
    await expect(applyEdit(addBack)).resolves.toMatchObject({
      count: 2,
      extendedUntil: adjustment.deadline,
    });
    const reschedule = {
      action: "schedule" as const,
      revision: 4,
      startsAt: delivery.startsAt,
      endsAt: new Date(Date.parse(adjustment.deadline) + 3600000).toISOString(),
    };
    await expect(applyEdit(reschedule)).resolves.toMatchObject({
      extendedUntil: null,
      revision: 5,
    });
    const revised = await db.$transaction((tx) =>
      detail(tx, second.actor, delivery.id, {}),
    );
    expect(
      revised.items.find((r) => r.id === learner.id)?.timing,
    ).toMatchObject({ extraMinutes: 30, deadline: reschedule.endsAt });
    expect(
      await db.assignmentChange.count({ where: { assignmentId: delivery.id } }),
    ).toBe(3);
    expect(
      await db.accommodation.count({ where: { assignmentId: delivery.id } }),
    ).toBe(2);
    await expect(
      db.$transaction((tx) =>
        changeDraft(tx, second.actor, disposable.id, {
          action: "archive",
          revision: 4,
        }),
      ),
    ).rejects.toMatchObject({ code: "OPEN_ASSIGNMENTS" });
    await expect(
      db.$transaction((tx) => stop(tx, second.actor, delivery.id, "close")),
    ).rejects.toMatchObject({ code: "STATE_CHANGED" });
    await expect(
      db.$transaction((tx) => stop(tx, second.actor, delivery.id, "cancel")),
    ).resolves.toMatchObject({ status: "cancelled", canEditSchedule: false });
    await expect(
      db.$transaction((tx) => defaults(tx, second.actor)),
    ).resolves.toEqual({
      attemptLimit: 3,
      release: "scheduled",
      canUseCohorts: true,
      canUseBrowser: false,
      canCheckWebcam: false,
    });
    await expect(adjust(increase)).rejects.toMatchObject({
      code: "WINDOW_CLOSED",
    });
    expect(
      await db.assignmentMessage.count({
        where: { assignmentId: delivery.id, kind: "cancelled" },
      }),
    ).toBe(2);
    expect(
      await db.assignmentMessage.count({
        where: {
          assignmentId: delivery.id,
          kind: { in: ["deadline", "start"] },
        },
      }),
    ).toBe(0);
    expect((await viewAssignment()).window).toBe("cancelled");
    expect((await listPersonal("past")).items).toMatchObject([
      { id: delivery.id, window: "cancelled" },
    ]);
    const activeDelivery = {
      ...delivery,
      attemptLimit: 2,
      release: "scheduled" as const,
      releaseAt: delivery.endsAt,
      id: randomUUID(),
      everyone: true,
      learners: [],
      cohorts: [],
      startsAt: new Date(Date.now() - 10000).toISOString(),
    };
    const all = await inspect(second.actor, activeDelivery);
    expect(all.count).toBe(2);
    const open = await db.$transaction((tx) =>
      schedule(tx, second.actor, { input: activeDelivery, hash: all.hash }),
    );
    expect(open).toMatchObject({ status: "active", canEditSchedule: true });
    await expect(
      applyEdit({ ...drop, revision: 0 }, second.actor, open.id),
    ).rejects.toMatchObject({ code: "EDIT_CONFLICT" });
    await expect(
      applyEdit(
        { ...reschedule, revision: 0, startsAt: open.startsAt },
        second.actor,
        open.id,
      ),
    ).rejects.toMatchObject({ code: "EDIT_CONFLICT" });
    await expect(
      applyEdit(
        {
          ...reschedule,
          revision: 0,
          startsAt: open.startsAt,
          endsAt: new Date(Date.parse(open.endsAt) - 60000).toISOString(),
        },
        second.actor,
        open.id,
      ),
    ).rejects.toMatchObject({ code: "EDIT_CONFLICT" });
    await expect(
      adjust(adjustment, second.actor, open.id),
    ).rejects.toMatchObject({ code: "RELEASE_CONFLICT" });
    await expect(
      db.$transaction((tx) => detail(tx, learner.actor, open.id, {})),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      db.$transaction((tx) => stop(tx, second.actor, open.id, "cancel")),
    ).rejects.toMatchObject({ code: "STATE_CHANGED" });
    await expect(
      applyEdit(
        {
          action: "schedule",
          revision: 0,
          startsAt: open.startsAt,
          endsAt: open.endsAt,
          reminderMinutes: 0,
        },
        second.actor,
        open.id,
      ),
    ).resolves.toMatchObject({ reminderMinutes: 0 });
    expect(
      await db.assignmentMessage.count({
        where: { assignmentId: open.id, kind: "deadline" },
      }),
    ).toBe(0);
    const candidate = {
      expectedUserId: learner.actor.user.id,
      clientId: randomUUID(),
      action: "start" as const,
      revision: 0,
      number: 1,
    };
    const runExam = (
      input: Parameters<typeof exam>[3],
      actor = learner.actor,
    ) => db.$transaction((tx) => exam(tx, actor, open.id, input));
    await expect(runExam(candidate, second.actor)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(
      runExam(candidate, {
        ...learner.actor,
        activeOrganizationId: foreign.id,
      }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const [a, b] = await Promise.all([runExam(candidate), runExam(candidate)]);
    // Each denied read rolls its fixture change back. An existing session and
    // matching client ID cannot override membership or recipient revocation.
    for (const change of ["inactive", "role", "withdrawn"] as const) {
      await expect(
        db.$transaction(async (tx) => {
          if (change === "withdrawn") {
            await tx.assignmentRecipient.update({
              where: {
                assignmentId_membershipId: {
                  assignmentId: open.id,
                  membershipId: learner.id,
                },
              },
              data: { removedAt: new Date() },
            });
          } else {
            await tx.membership.update({
              where: { id: learner.id },
              data:
                change === "inactive"
                  ? { active: false }
                  : { role: "instructor" },
            });
          }
          return exam(tx, learner.actor, open.id, {
            ...candidate,
            action: "read",
          });
        }),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    }
    expect((await overview(learner.actor)).schedule).toContainEqual(
      expect.objectContaining({ id: open.id, state: "running" }),
    );
    expect((await overview(second.actor)).schedule).toContainEqual(
      expect.objectContaining({
        id: open.id,
        state: "open",
        security: "standard",
      }),
    );
    await expect(overview(first.actor)).rejects.toMatchObject({ status: 403 });
    expect((await overview(unrelatedInstructor.actor)).schedule).toHaveLength(
      0,
    );
    const watch = (actor = second.actor, organizationId = org.id) =>
      db.$transaction((tx) =>
        progressRoom(tx, actor.id, {
          organizationId,
          assignmentId: open.id,
          userId: actor.user.id,
        }),
      );
    const monitoring = (enabled: boolean) =>
      db.plan.update({
        where: { id: plan.id },
        data: {
          capabilities: enabled
            ? ["cohortManagement", "browserProctoring"]
            : ["cohortManagement"],
        },
      });
    await expect(watch()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const board = (
      id: string,
      query: Parameters<typeof monitor>[3] = {},
      actor: Parameters<typeof monitor>[1] = second.actor,
    ) => db.$transaction((tx) => monitor(tx, actor, id, query));
    const liveList = () =>
      db.$transaction((tx) => liveAssignments(tx, second.actor, {}));
    await expect(liveList()).resolves.toEqual({
      enabled: false,
      items: [],
      next: null,
    });
    await expect(board(open.id)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await monitoring(true);
    expect((await liveList()).items.some((row) => row.id === open.id)).toBe(
      true,
    );
    await expect(watch()).resolves.toEqual({
      channel: "progress:" + org.id + ":" + open.id,
      membershipId: second.id,
    });
    for (const actor of [first.actor, learner.actor, admin]) {
      await expect(board(open.id, {}, actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(watch(actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    }
    await expect(
      board(open.id, {}, { ...second.actor, activeOrganizationId: foreign.id }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(watch(second.actor, foreign.id)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await db.session.update({
      where: { id: second.actor.id },
      data: { activeOrganizationId: null },
    });
    await expect(watch()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.session.update({
      where: { id: second.actor.id },
      data: { activeOrganizationId: org.id },
    });
    await expect(
      watch({ ...second.actor, id: randomUUID() }),
    ).rejects.toMatchObject({ code: "SIGN_IN_REQUIRED" });
    await db.membership.update({
      where: { id: second.id },
      data: { active: false },
    });
    await expect(watch()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.membership.update({
      where: { id: second.id },
      data: { active: true },
    });
    const observe = async () =>
      (await db.$transaction((tx) => detail(tx, second.actor, open.id, {})))
        .items;
    const snapshot = async () =>
      (await observe()).find((r) => r.id === learner.id)?.attempt;
    expect(await snapshot()).toEqual({
      number: 1,
      startedAt: expect.any(String),
      deadline: expect.any(String),
      finishedAt: null,
      state: "inProgress",
      answered: 0,
      total: 1,
    });
    expect(
      (await observe()).find((r) => r.id === otherLearner.id)?.attempt,
    ).toBeNull();
    for (const actor of [
      first.actor,
      admin,
      { ...second.actor, activeOrganizationId: foreign.id },
    ]) {
      await expect(
        db.$transaction((tx) => detail(tx, actor, open.id, {})),
      ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    }
    const flag = {
      ...candidate,
      action: "flag" as const,
      position: 0,
      flagged: true,
    };
    await expect(runExam(flag)).rejects.toMatchObject({
      code: "EXAM_CONFLICT",
    });
    await expect(
      runExam({ ...candidate, action: "move", position: 0 }),
    ).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    const confirmedControls = browserControls.parse(["focus", "clipboard"]);
    const reviewDelivery = {
      ...activeDelivery,
      security: "browser" as const,
      browserControls: confirmedControls,
      id: randomUUID(),
      navigation: "free" as const,
    };
    await monitoring(false);
    await expect(inspect(second.actor, reviewDelivery)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await monitoring(true);
    const reviewRoster = await inspect(second.actor, reviewDelivery);
    await db.$transaction((tx) =>
      schedule(tx, second.actor, {
        input: reviewDelivery,
        hash: reviewRoster.hash,
      }),
    );
    const reviewExam = (
      cmd: Parameters<typeof exam>[3],
      actor = learner.actor,
    ) => db.$transaction((tx) => exam(tx, actor, reviewDelivery.id, cmd));
    await expect(reviewExam(candidate)).rejects.toMatchObject({
      code: "EXAM_CONFLICT",
    });
    await monitoring(false);
    await expect(
      reviewExam({ ...candidate, confirmedControls }),
    ).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    await monitoring(true);
    const monitored = await reviewExam({ ...candidate, confirmedControls });
    const signal = {
      expectedUserId: candidate.expectedUserId,
      clientId: candidate.clientId,
      attemptId: monitored.id,
      kind: "hidden" as const,
    };
    const report = (input: Parameters<typeof reportBrowser>[3]) =>
      db.$transaction((tx) =>
        reportBrowser(tx, learner.actor, reviewDelivery.id, input),
      );
    await expect(
      report({ ...signal, kind: "fullscreenExit" }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      report({ ...signal, clientId: randomUUID() }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    // The same learner in a different session cannot reuse the active tab.
    await expect(
      db.$transaction((tx) =>
        reportBrowser(
          tx,
          { ...learner.actor, id: randomUUID() },
          reviewDelivery.id,
          signal,
        ),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    // This learner is also assigned, but the attempt belongs to someone else.
    await expect(
      db.$transaction((tx) =>
        reportBrowser(tx, otherLearner.actor, reviewDelivery.id, {
          ...signal,
          expectedUserId: otherLearner.actor.user.id,
        }),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });

    const scope = { attemptId: monitored.id, kind: signal.kind };
    expect(await db.browserSignal.count({ where: scope })).toBe(0);
    const burst = await Promise.all(
      Array.from({ length: 8 }, () => report(signal)),
    );
    expect(burst.filter((result) => result.recorded)).toHaveLength(1);
    expect(await db.browserSignal.count({ where: scope })).toBe(1);
    await expect(report(signal)).resolves.toEqual({ recorded: false });
    const flaggedSessions = await board(reviewDelivery.id, {
      filter: "flagged",
    });
    expect(flaggedSessions.items.map((item) => item.id)).toEqual([learner.id]);
    expect(flaggedSessions.counts).toMatchObject({
      active: 1,
      flagged: 1,
      uncertain: 0,
      submitted: 0,
    });
    expect(flaggedSessions.items[0]?.attempt).not.toHaveProperty("answers");
    expect(flaggedSessions.items[0]?.attempt).not.toHaveProperty("sessionId");
    expect(
      (await board(reviewDelivery.id, { filter: "flagged", after: learner.id }))
        .items,
    ).toEqual([]);
    expect(
      (await board(reviewDelivery.id, { filter: "waiting" })).items.some(
        (row) => row.id === otherLearner.id,
      ),
    ).toBe(true);
    await db.examAttempt.update({
      where: { id: monitored.id },
      data: { lastContactAt: new Date(Date.now() - 46000) },
    });
    expect(
      (await board(reviewDelivery.id, { filter: "uncertain" })).items.map(
        (item) => item.id,
      ),
    ).toEqual([learner.id]);
    await db.examAttempt.update({
      where: { id: monitored.id },
      data: { lastContactAt: new Date() },
    });
    expect(monitored).toMatchObject({
      flagged: [],
      missingRequired: [0],
    });
    await expect(reviewExam({ ...flag, position: 1 })).rejects.toMatchObject({
      code: "EXAM_CONFLICT",
    });
    const repeated = await Promise.all([reviewExam(flag), reviewExam(flag)]);
    for (const result of repeated)
      expect(result).toMatchObject({ flagged: [0], revision: 1, answered: [] });
    await expect(reviewExam({ ...flag, flagged: false })).rejects.toMatchObject(
      { code: "EXAM_CONFLICT" },
    );
    const otherCandidate = {
      ...candidate,
      expectedUserId: otherLearner.actor.user.id,
    };
    await expect(
      reviewExam(candidate, otherLearner.actor),
    ).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    const delayed = await reviewExam(
      { ...otherCandidate, confirmedControls },
      otherLearner.actor,
    );
    await expect(
      reviewExam({ ...candidate, action: "resume" }, otherLearner.actor),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(delayed).toMatchObject({ flagged: [] });
    const cutoff = new Date(Date.now() - 1000);
    await db.examAttempt.update({
      where: { id: delayed.id },
      data: { startedAt: new Date(Date.now() - 60000), deadline: cutoff },
    });
    await expect(
      db.$transaction((tx) =>
        reportBrowser(tx, otherLearner.actor, reviewDelivery.id, {
          ...signal,
          expectedUserId: otherCandidate.expectedUserId,
          attemptId: delayed.id,
        }),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    // Receipt reads must recover expiry before a worker has run.
    const recovered = await db.$transaction((tx) =>
      learnerView(tx, otherLearner.actor, reviewDelivery.id),
    );
    expect(recovered.receipt).toMatchObject({
      id: delayed.id,
      outcome: "expired",
      finishedAt: cutoff.toISOString(),
      grading: "pending",
      release: "unreleased",
    });
    expect(
      await db.examAttempt.findUnique({ where: { id: delayed.id } }),
    ).toMatchObject({
      finishedAt: cutoff,
      gradingRequiredAt: cutoff,
      receiptDueAt: cutoff,
    });
    const takeover = {
      confirmedControls,
      ...candidate,
      action: "resume" as const,
      clientId: randomUUID(),
      revision: 1,
    };
    await expect(reviewExam(takeover)).resolves.toMatchObject({
      flagged: [0],
      revision: 2,
    });
    await expect(report(signal)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    const readSignals = (actor = second.actor, after?: string) =>
      db.$transaction((tx) =>
        signalPage(tx, actor, reviewDelivery.id, {
          membershipId: learner.id,
          after,
        }),
      );
    const signals = await readSignals();
    expect(signals.items.map((item) => item.kind)).toEqual([
      "takeover",
      "hidden",
    ]);
    const reviewTarget = signals.items[0];
    if (!reviewTarget) throw Error("Expected a signal");
    const inbox = (
      actor = second.actor,
      filter: Parameters<typeof alerts>[3] = {},
    ) => db.$transaction((tx) => alerts(tx, actor, reviewDelivery.id, filter));
    const acknowledge = (
      actor = second.actor,
      id: string = reviewDelivery.id,
    ) => db.$transaction((tx) => markAlertRead(tx, actor, id, reviewTarget.id));
    expect(alertQuery.safeParse({ unread: "false" }).success).toBe(false);
    expect((await inbox()).unread).toBe(2);
    expect(
      (await inbox(second.actor, { kind: "hidden" })).items.map(
        (row) => row.kind,
      ),
    ).toEqual(["hidden"]);
    await expect(acknowledge(second.actor, open.id)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await expect(
      inbox(second.actor, { after: randomUUID() }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const decision = reviewSignalInput.parse({
      signalId: reviewTarget.id,
      revision: 0,
      note: " Technical follow-up ",
      decision: "followUp",
    });
    expect(
      reviewSignalInput.safeParse({ ...decision, note: "  " }).success,
    ).toBe(false);
    const saveReview = (input: typeof decision, actor = second.actor) =>
      db.$transaction((tx) =>
        reviewSignal(tx, actor, reviewDelivery.id, input),
      );
    const notes = (actor = second.actor) =>
      db.$transaction((tx) =>
        signalNotes(tx, actor, reviewDelivery.id, {
          signalId: reviewTarget.id,
        }),
      );
    for (const actor of [
      first.actor,
      admin,
      learner.actor,
      { ...second.actor, activeOrganizationId: foreign.id },
    ]) {
      await expect(inbox(actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(acknowledge(actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(readSignals(actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(saveReview(decision, actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
      await expect(notes(actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    }
    await expect(readSignals(second.actor, randomUUID())).rejects.toMatchObject(
      { code: "ACCESS_DENIED" },
    );
    const [original, replay] = await Promise.all([
      saveReview(decision),
      saveReview(decision),
    ]);
    expect(original).toEqual(replay);
    expect(
      await db.auditEvent.count({
        where: { targetId: original.id, action: "signal.reviewed" },
      }),
    ).toBe(1);
    await expect(
      saveReview({ ...decision, note: "Overwrite" }),
    ).rejects.toMatchObject({ code: "REVIEW_CHANGED" });
    await saveReview({
      ...decision,
      revision: 1,
      decision: "technical",
      note: "Confirmed reload",
    });
    expect((await notes()).items.map((n) => n.note)).toEqual([
      "Confirmed reload",
      "Technical follow-up",
    ]);
    expect((await readSignals()).items[0]?.latest?.revision).toBe(2);
    await monitoring(false);
    expect((await inbox()).unread).toBe(0);
    await expect(acknowledge()).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    expect((await readSignals()).items).toEqual([]);
    await expect(notes()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(saveReview(decision)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await monitoring(true);
    await Promise.all([acknowledge(), acknowledge()]);
    const remainingAlerts = await inbox(second.actor, { unread: "true" });
    expect(remainingAlerts.unread).toBe(1);
    expect(remainingAlerts.items.map((row) => row.kind)).toEqual(["hidden"]);
    expect((await notes()).items).toHaveLength(2);
    const observed = await db.$transaction((tx) =>
      detail(tx, second.actor, reviewDelivery.id, {}),
    );
    expect(
      observed.items.some(
        (i) =>
          i.attempt?.monitoring?.attention === 1 &&
          i.attempt.monitoring.takeovers === 1,
      ),
    ).toBe(true);
    // Tied timestamps must not skip or duplicate reports across pages.
    await db.browserSignal.createMany({
      data: Array.from({ length: 10 }, () => ({
        organizationId: org.id,
        attemptId: monitored.id,
        kind: "blur",
      })),
    });
    const newest = await readSignals();
    if (!newest.next) throw Error("Expected older reports");
    const older = await readSignals(second.actor, newest.next);
    expect(newest.items).toHaveLength(10);

    expect(older.items.map((item) => item.id)).toEqual(
      signals.items.map((item) => item.id),
    );
    expect(older.next).toBeNull();
    const firstAlerts = await inbox();
    if (!firstAlerts.next) throw Error("Missing alert cursor");
    const rest = await inbox(second.actor, { after: firstAlerts.next });
    expect(
      new Set([...firstAlerts.items, ...rest.items].map((row) => row.id)).size,
    ).toBe(12);
    expect(
      rest.items.find((row) => row.id === reviewTarget.id)?.readAt,
    ).toBeTruthy();
    await expect(
      reviewExam({ ...flag, flagged: false, revision: 2 }),
    ).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    await expect(
      reviewExam({
        ...flag,
        clientId: takeover.clientId,
        flagged: false,
        revision: 2,
      }),
    ).resolves.toMatchObject({
      flagged: [],
      revision: 3,
      missingRequired: [0],
    });
    await db.$transaction((tx) =>
      stop(tx, second.actor, reviewDelivery.id, "close"),
    );
    await monitoring(false);
    expect((await notes()).items).toHaveLength(2);
    await monitoring(true);
    await expect(reviewExam(flag)).resolves.toMatchObject({
      state: "submitted",
      outcome: "closed",
    });
    expect(
      (await board(reviewDelivery.id, { filter: "submitted" })).items.some(
        (row) => row.id === learner.id,
      ),
    ).toBe(true);
    expect(
      (await liveList()).items.some((row) => row.id === reviewDelivery.id),
    ).toBe(false);
    const cameraDelivery = {
      ...reviewDelivery,
      security: "webcam" as const,
      id: randomUUID(),
    };
    const previewCamera = () =>
      db.$transaction((tx) =>
        preview(tx, second.actor, { input: cameraDelivery }, true),
      );
    await expect(previewCamera()).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    await db.plan.update({
      where: { id: plan.id },
      data: {
        capabilities: [
          "cohortManagement",
          "browserProctoring",
          "webcamProctoring",
        ],
      },
    });
    await expect(inspect(second.actor, cameraDelivery)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    const cameraRoster = await previewCamera();
    const cameraSchedule = { input: cameraDelivery, hash: cameraRoster.hash };
    await expect(
      db.$transaction((tx) => schedule(tx, second.actor, cameraSchedule)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.$transaction((tx) =>
      schedule(tx, second.actor, cameraSchedule, true),
    );
    const cameraStart = () =>
      db.$transaction((tx) =>
        exam(tx, learner.actor, cameraDelivery.id, {
          ...candidate,
          confirmedControls,
        }),
      );
    await expect(cameraStart()).rejects.toMatchObject({
      code: "EXAM_CONFLICT",
    });
    const requestCamera = (actor = learner.actor, userId = actor.user.id) =>
      db.$transaction((tx) =>
        cameraRequest(tx, actor, cameraDelivery.id, userId),
      );
    const decideCamera = (
      actor = second.actor,
      decision: "approved" | "declined" = "approved",
      membershipId = learner.id,
    ) =>
      db.$transaction((tx) =>
        cameraDecision(tx, actor, cameraDelivery.id, {
          membershipId,
          decision,
        }),
      );
    await expect(decideCamera()).rejects.toMatchObject({
      code: "ALTERNATIVE_UNAVAILABLE",
    });
    await expect(
      requestCamera(learner.actor, otherLearner.actor.user.id),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await Promise.all([requestCamera(), requestCamera()]);
    await expect(cameraStart()).rejects.toMatchObject({
      code: "EXAM_CONFLICT",
    });
    for (const actor of [
      first.actor,
      admin,
      learner.actor,
      { ...second.actor, activeOrganizationId: foreign.id },
    ]) {
      await expect(decideCamera(actor)).rejects.toMatchObject({
        code: "ACCESS_DENIED",
      });
    }
    await requestCamera(otherLearner.actor);
    await decideCamera(second.actor, "declined", otherLearner.id);
    await expect(
      db.$transaction((tx) =>
        learnerView(tx, otherLearner.actor, cameraDelivery.id),
      ),
    ).resolves.toMatchObject({
      cameraAlternative: "declined",
      security: "webcam",
      used: 0,
    });
    await Promise.all([decideCamera(), decideCamera()]);
    expect(
      await db.auditEvent.count({
        where: {
          action: "camera.alternative.approved",
          targetId: cameraDelivery.id + "/" + learner.id,
        },
      }),
    ).toBe(1);
    await expect(
      db.$transaction((tx) =>
        learnerView(tx, learner.actor, cameraDelivery.id),
      ),
    ).resolves.toMatchObject({
      cameraAlternative: "approved",
      security: "browser",
      browserControls: confirmedControls,
      used: 0,
    });
    const alternative = await cameraStart();
    if (alternative.state !== "active")
      throw Error("Expected active alternative");
    await monitoring(false);
    const continueExam = (cmd: Parameters<typeof exam>[3]) =>
      db.$transaction((tx) => exam(tx, learner.actor, cameraDelivery.id, cmd));
    const resumeAlternative = {
      ...candidate,
      confirmedControls,
      action: "resume" as const,
    };
    await expect(continueExam(resumeAlternative)).resolves.toMatchObject({
      state: "active",
      id: alternative.id,
      deadline: alternative.deadline,
      revision: 1,
    });
    await expect(
      continueExam({
        ...candidate,
        action: "save",
        position: 0,
        answer: [0],
        revision: 1,
      }),
    ).resolves.toMatchObject({ answer: [0], revision: 2 });
    const finish = { ...candidate, action: "submit" as const, revision: 2 };
    const submitted = await continueExam(finish);
    expect(submitted).toMatchObject({
      state: "submitted",
      outcome: "manual",
      id: alternative.id,
    });
    await expect(continueExam(finish)).resolves.toEqual(submitted);
    await expect(
      continueExam({ ...candidate, confirmedControls, number: 2 }),
    ).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    await monitoring(true);
    await expect(decideCamera(second.actor, "declined")).rejects.toMatchObject({
      code: "ALTERNATIVE_UNAVAILABLE",
    });
    await db.$transaction((tx) =>
      stop(tx, second.actor, cameraDelivery.id, "close"),
    );
    await monitoring(true);
    expect(a.id).toBe(b.id);
    if (a.state !== "active") throw Error("Expected active exam");
    expect(a.question).toEqual({
      prompt: "Is it true?",
      type: "boolean",
      multiple: false,
      required: true,
      options: ["True", "False"],
    });
    expect(Date.parse(a.deadline)).toBeLessThanOrEqual(Date.parse(open.endsAt));
    await expect(
      runExam({ ...candidate, clientId: randomUUID() }),
    ).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    const resume = {
      ...candidate,
      action: "resume" as const,
      clientId: randomUUID(),
    };
    const resumed = await runExam(resume);
    expect(resumed).toMatchObject({
      id: a.id,
      deadline: a.deadline,
      revision: 1,
      question: a.question,
    });
    await expect(
      runExam({ ...candidate, action: "read" }),
    ).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    await adjust(
      { ...adjustment, deadline: open.endsAt },
      second.actor,
      open.id,
    );
    await expect(
      runExam({ ...resume, action: "read", revision: 1 }),
    ).resolves.toMatchObject({
      deadline: new Date(
        Math.min(Date.parse(a.deadline) + 900000, Date.parse(open.endsAt)),
      ).toISOString(),
    });
    const saveAnswer = {
      ...resume,
      action: "save" as const,
      revision: 1,
      position: 0,
      answer: [1],
    };
    await expect(runExam({ ...saveAnswer, answer: [2] })).rejects.toMatchObject(
      { code: "EXAM_CONFLICT" },
    );
    await expect(
      runExam({ ...resume, action: "submit", revision: 1 }),
    ).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    await concurrentExams(db, second.actor, open.id);
    await duringRefresh(db, second.actor, open.id, learner.id, "save", () =>
      Promise.all([runExam(saveAnswer), runExam(saveAnswer)]),
    );
    expect(await snapshot()).toMatchObject({
      answered: 1,
      state: "inProgress",
    });
    await expect(runExam({ ...saveAnswer, answer: [0] })).rejects.toMatchObject(
      { code: "EXAM_CONFLICT" },
    );
    const submit = { ...resume, action: "submit" as const, revision: 2 };
    // Simulate a failed commit. No notification or grading work may escape it.
    await expect(
      db.$transaction(async (tx) => {
        await exam(tx, learner.actor, open.id, submit);
        throw Error("rollback submission");
      }),
    ).rejects.toThrow("rollback submission");
    expect(
      await db.examAttempt.findUnique({ where: { id: a.id } }),
    ).toMatchObject({
      finishedAt: null,
      gradingRequiredAt: null,
      receiptDueAt: null,
    });
    const markEdit = {
      revision: 0,
      reason: "Rubric correction",
      feedback: "Revised",
      question: { position: 0, awarded: 0 },
    };
    for (const actor of [first.actor, learner.actor, admin])
      await expect(
        db.$transaction((tx) =>
          reviewSubmission(tx, actor, open.id, a.id, markEdit),
        ),
      ).rejects.toMatchObject({ status: 403 });
    const submissions = (actor = second.actor) =>
      db.$transaction((tx) => gradingQueue(tx, actor, open.id, {}));
    for (const actor of [first.actor, learner.actor, admin])
      await expect(submissions(actor)).rejects.toMatchObject({ status: 403 });
    expect((await submissions()).items.some((item) => item.id === a.id)).toBe(
      false,
    );
    expect(await gradeSubmission(db, org.id, a.id)).toBe(false);
    expect(await dispatchReceipt(db, env, a.id)).toBe(false);
    const receipts = await duringRefresh(
      db,
      second.actor,
      open.id,
      learner.id,
      "submit",
      () => Promise.all([runExam(submit), runExam(submit)]),
    );
    expect(receipts[0]).toEqual(receipts[1]);
    expect(receipts[0]).toMatchObject({ outcome: "manual", id: a.id });
    expect(await snapshot()).toMatchObject({
      state: "manual",
      finishedAt: expect.any(String),
    });
    expect(receipts[0]).toMatchObject({
      grading: "pending",
      release: "unreleased",
    });
    await db.user.update({
      where: { id: userId },
      data: { optionalNotices: false },
    });
    expect(await gradeSubmission(db, foreign.id, a.id)).toBe(false);
    const grade = () => gradeSubmission(db, org.id, a.id);
    expect((await Promise.all([grade(), grade()])).sort()).toEqual([
      false,
      true,
    ]);
    expect(await grade()).toBe(false);
    const overall = await db.$transaction((tx) =>
      reviewSubmission(tx, second.actor, open.id, a.id, {
        ...markEdit,
        question: null,
      }),
    );
    expect(overall).toMatchObject({
      total: "2",
      feedback: "Revised",
      revision: 1,
    });
    await expect(
      db.$transaction((tx) =>
        reviewSubmission(tx, second.actor, open.id, a.id, markEdit),
      ),
    ).rejects.toMatchObject({ status: 409 });
    const graded = await db.$transaction((tx) =>
      gradingQueue(tx, second.actor, open.id, { filter: "graded" }),
    );
    expect(graded.items).toContainEqual(
      expect.objectContaining({ id: a.id, status: "graded" }),
    );
    expect(JSON.stringify(graded)).not.toMatch(
      /"answers"|"breakdown"|"sessionId"|"awarded"/,
    );
    expect(
      await db.attemptGrade.findUniqueOrThrow({ where: { attemptId: a.id } }),
    ).toMatchObject({
      dueAt: null,
      finalizedAt: expect.any(Date),
      breakdown: {
        total: "2",
        maximum: "2",
        percentage: "100.00",
        // Version 1 had no pass threshold. Version 2 must not supply one.
        passed: null,
      },
    });
    expect(
      await db.auditEvent.count({
        where: {
          organizationId: org.id,
          targetId: a.id,
          action: "grade.finalized",
        },
      }),
    ).toBe(1);
    expect(await runExam(submit)).toEqual({
      ...receipts[0],
      grading: "complete",
    });
    const manualMessage = await submissionMessage(db, a.id);
    expect(manualMessage?.text).toContain("You submitted your exam");
    expect(manualMessage?.text).not.toMatch(
      /Is it true|correct|score|marks|grade/i,
    );
    expect(manualMessage?.userId).toBe(userId);
    expect(
      (
        await Promise.all([
          dispatchReceipt(db, env, a.id),
          dispatchReceipt(db, env, a.id),
        ])
      ).sort(),
    ).toEqual([false, true]);
    expect(
      await db.notice.count({ where: { userId, message: { contains: a.id } } }),
    ).toBe(1);
    expect(
      await db.examAttempt.findUnique({ where: { id: a.id } }),
    ).toMatchObject({
      receiptDueAt: null,
      gradingRequiredAt: expect.any(Date),
    });
    const finalTry = await runExam({ ...candidate, number: 2 });
    expect(finalTry.id).not.toBe(a.id);
    // A delayed retry of the first submission cannot submit or expose the retake.
    await expect(runExam(submit)).resolves.toMatchObject({
      state: "submitted",
      id: a.id,
      number: 1,
      outcome: "manual",
    });
    await expect(
      runExam({ ...candidate, action: "read", number: 2 }),
    ).resolves.toMatchObject({
      state: "active",
      id: finalTry.id,
      number: 2,
      revision: 0,
      answer: [],
    });
    expect(await snapshot()).toMatchObject({ number: 2, answered: 0 });
    await monitoring(false);
    await expect(watch()).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(await snapshot()).toMatchObject({ number: 1, state: "manual" });
    await expect(
      runExam({ ...candidate, number: 2, action: "read" }),
    ).resolves.toMatchObject({ id: finalTry.id, state: "active" });
    await monitoring(true);
    await expect(runExam({ ...candidate, number: 3 })).rejects.toMatchObject({
      code: "EXAM_CONFLICT",
    });
    const disconnected = await runExam(otherCandidate, otherLearner.actor);
    const edit = { ...otherCandidate, action: "save" as const, position: 0 };
    await expect(
      runExam({ ...edit, answer: [0] }, otherLearner.actor),
    ).resolves.toMatchObject({ answer: [0], revision: 1 });
    // Simulate a two-hour backlog. A late save and restarted workers must
    // agree on the original cutoff and retain the last acknowledged answer.
    const missedDeadline = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await db.examAttempt.update({
      where: { id: disconnected.id },
      data: {
        startedAt: new Date(missedDeadline.getTime() - 60000),
        deadline: missedDeadline,
      },
    });
    const lateEdit = { ...edit, revision: 1, answer: [1] };
    expect(
      (await observe()).find((r) => r.id === otherLearner.id)?.attempt?.state,
    ).toBe("finalizing");
    const [expired] = await Promise.all([
      runExam(lateEdit, otherLearner.actor),
      expireAttempts(db),
      expireAttempts(db),
    ]);
    expect(expired).toMatchObject({
      outcome: "expired",
      finishedAt: missedDeadline.toISOString(),
    });
    await expect(runExam(lateEdit, otherLearner.actor)).resolves.toEqual(
      expired,
    );
    await expect(
      runExam({ ...candidate, action: "read" }, otherLearner.actor),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(
      await db.examAttempt.findUnique({ where: { id: disconnected.id } }),
    ).toMatchObject({
      answers: { "0": [0] },
      outcome: "expired",
      finishedAt: missedDeadline,
      gradingRequiredAt: expect.any(Date),
      receiptDueAt: expect.any(Date),
    });
    await expect(
      db.$transaction((tx) => stop(tx, second.actor, open.id, "close")),
    ).resolves.toMatchObject({ status: "closed" });
    await expect(
      runExam({ ...candidate, number: 2, action: "read" }),
    ).resolves.toMatchObject({ id: finalTry.id, outcome: "closed" });
    expect(await snapshot()).toMatchObject({ state: "closed" });
    expect((await submissionMessage(db, disconnected.id))?.text).toContain(
      "Time expired",
    );
    expect((await submissionMessage(db, finalTry.id))?.text).toContain(
      "instructor closed",
    );
    await db.membership.update({
      where: { id: otherLearner.id },
      data: { active: false },
    });
    expect(await submissionMessage(db, disconnected.id)).toBeUndefined();
    expect(await dispatchReceipt(db, env, disconnected.id)).toBe(false);
    expect(
      await db.notice.count({
        where: { message: { contains: disconnected.id } },
      }),
    ).toBe(0);
    await db.membership.update({
      where: { id: otherLearner.id },
      data: { active: true },
    });
    await reconcileReceipts(db, env);
    await reconcileReceipts(db, env);
    expect(
      await db.notice.count({
        where: { userId, message: { contains: finalTry.id } },
      }),
    ).toBe(1);
    expect(
      await db.notice.count({
        where: { message: { contains: disconnected.id } },
      }),
    ).toBe(0);
    expect(
      await db.examAttempt.count({
        where: {
          organizationId: org.id,
          assignmentId: open.id,
          gradingRequiredAt: { not: null },
          receiptDueAt: null,
        },
      }),
    ).toBe(3);
    await gradeSubmission(db, org.id, finalTry.id);
    for (const actor of [first.actor, learner.actor, admin])
      await expect(
        db.$transaction((tx) => analytics(tx, actor, open.id)),
      ).rejects.toMatchObject({ status: 403 });
    expect(
      await db.$transaction((tx) => analytics(tx, second.actor, open.id)),
    ).toMatchObject({
      eligible: 2,
      started: 2,
      completed: 2,
      pending: 1,
      graded: 1,
      assessed: 0,
      passed: 0,
      average: 100,
      bands: [0, 0, 0, 0, 1],
    });
    const getReport = (actor: typeof admin, query: unknown) =>
      db.$transaction((tx) =>
        performanceReport(tx, actor, reportQuery.parse(query)),
      );
    expect(
      reportQuery.safeParse({ from: "2026-03-31", to: "2026-03-30" }).success,
    ).toBe(false);
    expect(reportQuery.safeParse({ organizationId: org.id }).success).toBe(
      false,
    );
    const filter = { versionId: v1.id };
    await expect(getReport(learner.actor, filter)).rejects.toMatchObject({
      status: 403,
    });
    await expect(getReport(first.actor, filter)).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      getReport({ ...first.actor, activeOrganizationId: foreign.id }, filter),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      getReport(second.actor, { group: "instructor" }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(getReport(first.actor, {})).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      getReport(unrelatedInstructor.actor, filter),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      (await getReport(unrelatedInstructor.actor, {})).summary.eligible,
    ).toBe(0);
    const aggregate = await getReport(admin, filter);
    expect(aggregate.summary).toMatchObject({
      eligible: 6,
      graded: 1,
      average: 100,
      assessed: 0,
      passed: 0,
    });
    expect(aggregate.summary.flagged).toBeGreaterThan(0);
    expect(aggregate.rows).toMatchObject([{ id: v1.id, graded: 1 }]);
    expect((await getReport(second.actor, filter)).summary).toEqual(
      aggregate.summary,
    );
    expect(JSON.stringify(aggregate)).not.toMatch(
      /"answers"|"breakdown"|"feedback"|"note"|"sessionId"/,
    );
    expect(
      (await getReport(admin, { ...filter, group: "instructor" })).rows,
    ).toMatchObject([{ id: second.id }]);
    await enroll(learner.id);
    const extra = Array.from({ length: 15 }, (_, i) => ({
      organizationId: org.id,
      id: randomUUID(),
      name: "Group " + String(i + 1).padStart(2, "0"),
    }));
    await db.cohort.createMany({ data: extra });
    await db.cohortMember.createMany({
      data: extra.map((c) => ({
        organizationId: org.id,
        cohortId: c.id,
        membershipId: learner.id,
      })),
    });
    const questions = { ...filter, group: "question", cohortId: cohort.id };
    expect(reportQuery.safeParse({ group: "question" }).success).toBe(false);
    for (const actor of [
      learner.actor,
      unrelatedInstructor.actor,
      { ...first.actor, activeOrganizationId: foreign.id },
    ])
      await expect(getReport(actor, questions)).rejects.toMatchObject({
        status: 403,
      });
    const byQuestion = await getReport(admin, questions);
    expect(byQuestion).toMatchObject({
      summary: { eligible: 3, graded: 1 },
      rows: [],
      questions: [
        {
          number: 1,
          type: "boolean",
          prompt: null,
          answered: 1,
          omitted: 0,
          full: 1,
          partial: 0,
          zero: 0,
          average: 100,
        },
      ],
    });
    expect(JSON.stringify(byQuestion)).not.toMatch(
      /Is it true|correct|feedback|answers|breakdown/i,
    );
    expect(
      (await getReport(admin, { ...questions, q: "true?" })).questions,
    ).toEqual([]);
    expect(
      (await getReport(admin, { ...questions, q: "q1" })).questions,
    ).toEqual(byQuestion.questions);
    expect(
      (await getReport(second.actor, { ...questions, q: "TRUE?" })).questions,
    ).toMatchObject([{ prompt: "Is it true?" }]);
    expect(
      (await getReport(second.actor, { ...questions, from: "2100-01-01" }))
        .questions,
    ).toEqual([]);
    const groups = { ...filter, group: "cohort" };
    const comparison = await getReport(admin, groups);
    expect(comparison.summary).toEqual(aggregate.summary);
    expect(comparison.rows).toHaveLength(15);
    expect(comparison.more).toBe(true);
    expect((await getReport(admin, { ...groups, page: 2 })).rows).toMatchObject(
      [{ id: cohort.id, eligible: 3 }],
    );
    expect(
      (await getReport(admin, { ...groups, q: "INDUCTION" })).rows,
    ).toHaveLength(1);
    const subset = await getReport(second.actor, {
      ...filter,
      cohortId: cohort.id,
      group: "learner",
    });
    expect(subset.rows).toMatchObject([{ id: learner.id, eligible: 3 }]);
    await expect(
      getReport(admin, { ...filter, cohortId: randomUUID() }),
    ).rejects.toMatchObject({ status: 403 });
    for (const actor of [admin, second.actor]) {
      const snapshot = await overview(actor);
      expect(snapshot).toMatchObject({
        eligible: aggregate.summary.eligible,
        completed: aggregate.summary.completed,
        average: aggregate.summary.average,
        pending: aggregate.summary.pending,
      });
      expect(snapshot.recent.length).toBeGreaterThan(0);
    }
    expect((await overview(unrelatedInstructor.actor)).recent).toEqual([]);
    await checkExports(
      db,
      env,
      admin,
      second.actor,
      unrelatedInstructor.actor,
      learner.actor,
      plan.id,
      v1.id,
    );
    const ownResults = () =>
      db.$transaction((tx) =>
        results(tx, learner.actor, { assignmentId: open.id }),
      );
    await expect(
      db.$transaction((tx) =>
        publishResult(tx, second.actor, open.id, a.id, 1),
      ),
    ).rejects.toMatchObject({ status: 409 });
    await reconcileResults(db, env);
    expect((await ownResults()).items).toMatchObject([
      { status: "awaiting", best: null },
      { status: "awaiting", best: null },
    ]);
    await expect(
      db.$transaction((tx) => viewResult(tx, learner.actor, a.id)),
    ).rejects.toMatchObject({ status: 403 });
    try {
      vi.setSystemTime(Date.parse(activeDelivery.releaseAt) + 1000);
      await Promise.all([reconcileResults(db, env), reconcileResults(db, env)]);
    } finally {
      vi.useRealTimers();
    }
    expect((await ownResults()).items).toMatchObject([
      { status: "released", best: { number: 1, total: "2" } },
      { status: "released", best: { number: 1, total: "2" } },
    ]);
    expect(
      await db.auditEvent.count({
        where: { action: "result.released", targetId: a.id },
      }),
    ).toBe(1);
    for (const actor of [otherLearner.actor, admin, second.actor])
      await expect(
        db.$transaction((tx) => viewResult(tx, actor, a.id)),
      ).rejects.toMatchObject({ status: 403 });
    for (const [targetId, action] of [
      [a.id, "attempt.submitted"],
      [disconnected.id, "attempt.expired"],
      [finalTry.id, "attempt.closed"],
    ] as const) {
      expect(await db.auditEvent.count({ where: { targetId, action } })).toBe(
        1,
      );
    }
    await expect(
      db.$transaction((tx) =>
        schedule(tx, second.actor, { input: activeDelivery, hash: all.hash }),
      ),
    ).resolves.toMatchObject({ status: "closed" });

    await db.$transaction((tx) =>
      changeDraft(tx, second.actor, disposable.id, {
        action: "archive",
        revision: 4,
      }),
    );
    await expect(review(admin, "published")).resolves.toEqual({
      items: [],
      next: null,
    });
    await expect(review(admin, "archived")).resolves.toMatchObject({
      items: [{ id: disposable.id, status: "archived" }],
    });
    await expect(copy(5)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(publishRevision(5)).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
    const old = await db.$transaction((tx) =>
      version(tx, second.actor, disposable.id, v1.id),
    );
    expect(old.settings.title).toBe("Disposable");
    expect(old.questions).toEqual(inputSheet.questions);
    await expect(
      db.$transaction((tx) => history(tx, second.actor, disposable.id)),
    ).resolves.toEqual({ items: [v2, v1], next: null });
    await expect(
      db.$transaction((tx) => history(tx, second.actor, disposable.id, 2)),
    ).resolves.toEqual({ items: [v1], next: null });
    const unused = await db.$transaction((tx) =>
      createDraft(tx, second.actor, "Unused"),
    );
    await db.$transaction((tx) =>
      changeDraft(tx, second.actor, unused.id, {
        action: "delete",
        revision: 1,
      }),
    );
    const race = await Promise.allSettled([
      db.$transaction((tx) => createDraft(tx, second.actor, "Concurrent")),
      db.$transaction((tx) => removeMember(tx, admin, second.id)),
    ]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(race.find((r) => r.status === "rejected")).toMatchObject({
      reason: {
        code: expect.stringMatching(/^(ACTIVE_ASSESSMENTS|ACCESS_DENIED)$/),
      },
    });
  } finally {
    await deps.close();
  }
}, 30000);
