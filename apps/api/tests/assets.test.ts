import { activity } from "../src/assignments/activity.js";
import { checkShuffledOutcomes } from "./question-outcomes.js";
import { performance as report } from "../src/assignments/performance.js";
import { analytics } from "../src/assignments/analytics.js";
import { setReview } from "../src/assignments/answer-review.js";
import { publishResult, reconcileResults } from "../src/assignments/release.js";
import { results as listResults, result } from "../src/assignments/results.js";
import { stop } from "../src/assignments/service.js";
import {
  reviewSubmission,
  grantAnswer,
} from "../src/assignments/submission-review.js";
import { gradingQueue } from "../src/assignments/grading-queue.js";
import { concurrentEvidence } from "./concurrent-evidence.js";
import { submitEvidence, evidenceAccess } from "../src/assignments/evidence.js";
import { timeline } from "../src/assignments/signal-reviews.js";
import { exam } from "../src/assignments/exam.js";
import { validatePdf } from "../src/files/pdf.js";
import { duplicateDraft } from "../src/assessments/drafts.js";
import { publish } from "../src/assessments/versions.js";
import { gradeSubmission } from "../src/assignments/grading.js";
import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import sharp from "sharp";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision } from "../src/identity/tenancy.js";
import {
  beginAsset,
  assetStatus,
  deleteAsset,
  assetKey,
} from "../src/files/assets.js";
import {
  createDraft,
  changeDraft,
  readQuestions,
} from "../src/assessments/drafts.js";
import { currentAssets, assetInput } from "../src/files/assets.js";
import { processAssets } from "../src/files/worker.js";
const onWrite = vi.hoisted(() => vi.fn<(key: string) => void>());
const blockedDeletes = vi.hoisted(() => new Set<string>());
const objects = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("../src/files/storage.js", () => ({
  storage: () => ({
    upload: async () => "https://storage.example.test/upload",
    download: async (key: string) => {
      if (!objects.has(key)) throw Error("Missing validated image");
      return "https://storage.example.test/authorized";
    },
    read: async (key: string, size: number) => {
      const b = objects.get(key);
      if (!b || b.length !== size) throw Error("Invalid size");
      return b;
    },
    write: async (key: string, b: Buffer) => {
      objects.set(key, b);
      onWrite(key);
    },
    remove: async (key: string) => {
      if (blockedDeletes.has(key)) throw Error("Storage unavailable");
      objects.delete(key);
    },
    close: () => {},
  }),
}));
test("private assets enforce concurrent quotas, tenant access, validation and cleanup", async () => {
  const env = {
    ...readEnvironment(),
    CLAMAV_HOST: "127.0.0.1",
    CLAMAV_PORT: 3310,
  };
  if (env.APP_ENV !== "test") throw Error("Use isolated test services.");
  const deps = services(env),
    db = deps.db;
  try {
    async function owner() {
      const id = randomUUID();
      await db.user.create({
        data: {
          id,
          name: "Asset test",
          email: id + "@example.test",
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
      const org = await db.$transaction(async (tx) =>
        provision(
          tx,
          await principal(tx, id),
          "Asset organization",
          randomUUID(),
        ),
      );
      return { org, actor: await principal(db, id) };
    }
    const a = await owner(),
      b = await owner();
    const plan = await db.plan.create({
      data: { id: randomUUID(), storageLimitBytes: 5242880n },
    });
    await db.organization.update({
      where: { id: a.org.id },
      data: { planId: plan.id },
    });
    const image = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "#3344aa" },
    })
      .png()
      .toBuffer();
    const input = {
      purpose: "logo" as const,
      contentType: "image/png" as const,
      bytes: image.length,
    };
    const results = await Promise.allSettled(
      [1, 2].map(() =>
        db.$transaction((tx) => beginAsset(tx, a.actor, env, input)),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "STORAGE_LIMIT" },
    });
    const row = await db.privateAsset.findFirstOrThrow({
      where: { organizationId: a.org.id },
    });
    expect(
      await db.$transaction((tx) => assetStatus(tx, a.actor, env, row.id)),
    ).toMatchObject({ state: "pending", url: null });
    await expect(
      db.$transaction((tx) => assetStatus(tx, b.actor, env, row.id)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    objects.set(assetKey(row.id), image);
    await db.$transaction((tx) => assetStatus(tx, a.actor, env, row.id, true));
    await processAssets(db, env);
    expect(
      await db.$transaction((tx) => assetStatus(tx, a.actor, env, row.id)),
    ).toMatchObject({
      state: "ready",
      url: "https://storage.example.test/authorized",
    });
    expect(objects.has(assetKey(row.id, true))).toBe(true);
    await db.$transaction((tx) => deleteAsset(tx, a.actor, row.id));
    expect(
      await db.$transaction((tx) => assetStatus(tx, a.actor, env, row.id)),
    ).toMatchObject({ state: "deleted", url: null });
    await db.privateAsset.update({
      where: { id: row.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.size).toBe(0);
    const bad = await db.$transaction((tx) =>
      beginAsset(tx, a.actor, env, { ...input, bytes: 4 }),
    );
    objects.set(assetKey(bad.id), Buffer.from("oops"));
    await db.$transaction((tx) => assetStatus(tx, a.actor, env, bad.id, true));
    await processAssets(db, env);
    expect(
      await db.$transaction((tx) => assetStatus(tx, a.actor, env, bad.id)),
    ).toMatchObject({ state: "rejected", url: null });
    await db.plan.update({
      where: { id: plan.id },
      data: { storageLimitBytes: 40n * 1024n * 1024n, assessmentLimit: 3 },
    });
    const teacher = { ...b.actor, activeOrganizationId: a.org.id };
    await db.membership.create({
      data: {
        organizationId: a.org.id,
        userId: teacher.user.id,
        role: "instructor",
      },
    });
    const draft = await db.$transaction((tx) =>
      createDraft(tx, teacher, "Illustrated"),
    );
    const other = await db.$transaction((tx) =>
      createDraft(tx, teacher, "Other draft"),
    );
    const request = {
      ...input,
      purpose: "question" as const,
      draftId: draft.id,
    };
    expect(assetInput.safeParse({ ...input, draftId: draft.id }).success).toBe(
      false,
    );
    await expect(
      db.$transaction((tx) => beginAsset(tx, a.actor, env, request)),
    ).rejects.toMatchObject({ status: 403 });
    const reserveImage = () =>
      db.$transaction((tx) => beginAsset(tx, teacher, env, request));
    const first = await reserveImage(),
      second = await reserveImage(),
      abandoned = await reserveImage();
    const save = (revision: number, ids: string[], id = draft.id) =>
      db.$transaction((tx) =>
        changeDraft(tx, teacher, id, {
          action: "questions",
          input: {
            revision,
            questions: ids.map((id) => ({
              type: "written",
              prompt: "Explain the diagram",
              required: true,
              marks: 2,
              image: { id, alt: "Diagram" },
            })),
          },
        }),
      );
    await expect(save(1, [first.id])).rejects.toMatchObject({
      code: "IMAGE_UNAVAILABLE",
    });
    for (const item of [first, second, abandoned]) {
      objects.set(assetKey(item.id), image);
      await db.$transaction((tx) =>
        assetStatus(tx, teacher, env, item.id, true),
      );
    }
    await processAssets(db, env);
    await expect(
      db.$transaction((tx) => assetStatus(tx, teacher, env, first.id)),
    ).resolves.toMatchObject({ state: "ready", url: expect.any(String) });
    for (const actor of [a.actor, b.actor])
      await expect(
        db.$transaction((tx) => assetStatus(tx, actor, env, first.id)),
      ).rejects.toMatchObject({ status: 403 });
    await expect(
      db.$transaction((tx) => currentAssets(tx, teacher, env)),
    ).resolves.toEqual([]);
    await expect(
      db.$transaction((tx) => deleteAsset(tx, teacher, first.id)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(save(1, [first.id], other.id)).rejects.toMatchObject({
      code: "IMAGE_UNAVAILABLE",
    });
    await save(1, [first.id, first.id, second.id]);
    await save(2, [first.id]);
    await expect(
      db.$transaction((tx) => readQuestions(tx, teacher, draft.id)),
    ).resolves.toMatchObject({
      questions: [{ image: { id: first.id, alt: "Diagram" } }],
    });
    await db.privateAsset.updateMany({
      where: { draftId: draft.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.has(assetKey(first.id, true))).toBe(true);
    for (const item of [second, abandoned])
      expect(objects.has(assetKey(item.id, true))).toBe(false);
    const clone = await db.$transaction((tx) =>
      duplicateDraft(tx, teacher, draft.id, {
        title: "Diagram copy",
        revision: 3,
      }),
    );
    const cloneSheet = await db.$transaction((tx) =>
      readQuestions(tx, teacher, clone.id),
    );
    const alias = cloneSheet.questions[0]?.image;
    if (!alias) throw Error("Missing copied image");
    expect(alias.alt).toBe("Diagram");
    expect(alias.id).not.toBe(first.id);
    await expect(save(1, [first.id], clone.id)).rejects.toMatchObject({
      code: "IMAGE_UNAVAILABLE",
    });
    await db.$transaction((tx) =>
      changeDraft(tx, teacher, draft.id, { action: "delete", revision: 3 }),
    );
    await db.privateAsset.update({
      where: { id: first.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.has(assetKey(first.id, true))).toBe(true);
    await expect(
      db.$transaction((tx) => assetStatus(tx, teacher, env, alias.id)),
    ).resolves.toMatchObject({ state: "ready", url: expect.any(String) });
    const again = await db.$transaction((tx) =>
      duplicateDraft(tx, teacher, clone.id, {
        title: "Another copy",
        revision: 1,
      }),
    );
    const refs = await db.privateAsset.findMany({
      where: { sourceId: first.id },
    });
    expect(refs).toHaveLength(2);
    for (const item of [clone, again]) {
      await db.$transaction((tx) =>
        changeDraft(tx, teacher, item.id, { action: "delete", revision: 1 }),
      );
      await db.privateAsset.updateMany({
        where: { id: { in: refs.map((ref) => ref.id) }, state: "deleted" },
        data: { expiresAt: new Date(0) },
      });
      await processAssets(db, env);
      expect(objects.has(assetKey(first.id, true))).toBe(true);
    }
    await processAssets(db, env);
    expect(objects.has(assetKey(first.id, true))).toBe(false);
    const pinned = await db.$transaction((tx) =>
      beginAsset(tx, teacher, env, { ...request, draftId: other.id }),
    );
    objects.set(assetKey(pinned.id), image);
    await db.$transaction((tx) =>
      assetStatus(tx, teacher, env, pinned.id, true),
    );
    await processAssets(db, env);
    await db.$transaction((tx) =>
      changeDraft(tx, teacher, other.id, {
        action: "questions",
        input: {
          revision: 1,
          questions: [
            {
              type: "file",
              prompt: "Upload your drawing",
              required: true,
              marks: 2,
              image: { id: pinned.id, alt: "Reference drawing" },
              allowedTypes: ["image/png", "application/pdf"],
              maxFiles: 1,
              maxBytesPerFile: 4096,
            },
            {
              type: "written",
              prompt: "Explain your drawing",
              marks: 2,
              required: true,
            },
          ],
        },
      }),
    );
    const version = await db.$transaction((tx) =>
      publish(tx, teacher, other.id, 2),
    );
    await save(2, [], other.id);
    await db.$transaction((tx) =>
      changeDraft(tx, teacher, other.id, { action: "archive", revision: 3 }),
    );
    await db.privateAsset.update({
      where: { id: pinned.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.has(assetKey(pinned.id, true))).toBe(true);
    await expect(
      db.$transaction((tx) => assetStatus(tx, teacher, env, pinned.id)),
    ).resolves.toMatchObject({ state: "ready", url: expect.any(String) });
    await expect(
      db.privateAsset.delete({ where: { id: pinned.id } }),
    ).rejects.toThrow(/immutable/);
    const student = await owner();
    const organizationId = a.org.id;
    const learner = { ...student.actor, activeOrganizationId: organizationId };
    const member = await db.membership.create({
      data: { organizationId, userId: learner.user.id, role: "learner" },
    });
    const assignment = await db.assignment.create({
      data: {
        id: randomUUID(),
        organizationId,
        versionId: version.id,
        startsAt: new Date(Date.now() - 10000),
        endsAt: new Date(Date.now() + 3600000),
        attemptLimit: 2,
        instructions: "",
        security: "standard",
        navigation: "free",
        release: "manual",
        reviewHash: randomUUID(),
      },
    });
    await db.assignmentRecipient.create({
      data: {
        organizationId,
        assignmentId: assignment.id,
        membershipId: member.id,
      },
    });
    const command = (input: Parameters<typeof exam>[3]) =>
      db.$transaction((tx) => exam(tx, learner, assignment.id, input, env));
    const control = {
      expectedUserId: learner.user.id,
      clientId: randomUUID(),
      revision: 0,
      number: 1,
      position: 0,
    };
    const start = await command({ ...control, action: "start" });
    expect(start).toMatchObject({
      state: "active",
      question: {
        type: "file",
        image: {
          alt: "Reference drawing",
          url: "https://storage.example.test/authorized",
        },
        limits: { maxFiles: 1 },
      },
      files: [],
    });
    expect(JSON.stringify(start)).not.toContain(pinned.id);
    await expect(
      db.$transaction((tx) => assetStatus(tx, learner, env, pinned.id)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      command({ ...control, action: "save", answer: "forged" }),
    ).rejects.toMatchObject({ status: 409 });
    const file = {
      contentType: "image/png" as const,
      bytes: image.length,
      fileName: "solution.png",
    };
    const reserve = { ...control, action: "reserve" as const, file };
    for (const invalid of [
      { ...file, bytes: 4097 },
      { ...file, contentType: "image/jpeg" as const },
    ]) {
      await expect(
        command({ ...reserve, file: invalid }),
      ).rejects.toMatchObject({ status: 409 });
    }
    // A downgrade must not strand an admitted learner or extend the old
    // quota to unrelated uploads. Keep it in force through finalization.
    const lowerPlan = await db.plan.create({
      data: { id: randomUUID(), storageLimitBytes: 0n },
    });
    await db.organization.update({
      where: { id: organizationId },
      data: { planId: lowerPlan.id },
    });
    await expect(
      db.$transaction((tx) => beginAsset(tx, a.actor, env, input)),
    ).rejects.toMatchObject({ code: "STORAGE_LIMIT" });
    const reserved = await command(reserve);
    if (reserved.state !== "active" || !reserved.upload)
      throw Error("Reservation missing");
    const assetId = reserved.upload.id;
    const task = { ...control, assetId, revision: 1 };
    await expect(command({ ...reserve, revision: 1 })).rejects.toMatchObject({
      status: 409,
    });
    await expect(
      command({ ...task, action: "attach", assetId: pinned.id }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(command({ ...task, action: "attach" })).rejects.toMatchObject({
      status: 409,
    });
    objects.set(assetKey(assetId), image);
    await command({ ...task, action: "scan" });
    await processAssets(db, env);
    await expect(
      command({ ...control, action: "read" }),
    ).resolves.toMatchObject({
      files: [{ state: "ready", attached: false }],
      answered: [],
    });
    await expect(
      command({ ...control, revision: 2, action: "submit" }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      command({ ...task, revision: 2, action: "attach" }),
    ).resolves.toMatchObject({ files: [{ attached: true }], answered: [0] });
    await expect(
      db.$transaction((tx) => assetStatus(tx, learner, env, assetId)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      db.$transaction((tx) => deleteAsset(tx, learner, assetId)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      command({ ...task, action: "discard", revision: 3 }),
    ).resolves.toMatchObject({ files: [], answered: [] });
    // Simulate an unavailable scanner without disrupting the healthy daemon.
    const interrupted = await command({ ...reserve, revision: 4 });
    if (interrupted.state !== "active" || !interrupted.upload)
      throw Error("Missing outage reservation");
    const failedId = interrupted.upload.id;
    objects.set(assetKey(failedId), image);
    await command({
      ...control,
      action: "scan",
      revision: 5,
      assetId: failedId,
    });
    await processAssets(db, { ...env, CLAMAV_PORT: 1 });
    expect(objects.has(assetKey(failedId, true))).toBe(false);
    await expect(
      command({ ...control, action: "read" }),
    ).resolves.toMatchObject({
      files: [{ state: "rejected", attached: false }],
      answered: [],
    });
    await expect(
      command({ ...control, action: "attach", revision: 6, assetId: failedId }),
    ).rejects.toMatchObject({ status: 409 });
    await command({
      ...control,
      action: "discard",
      revision: 6,
      assetId: failedId,
    });
    const pdf = testDocument();
    await expect(
      validatePdf(testDocument("/OpenAction << /S /JavaScript /JS (test) >>")),
    ).rejects.toThrow("Interactive PDF");
    const response = await command({
      ...reserve,
      revision: 7,
      file: {
        fileName: "work.pdf",
        bytes: pdf.length,
        contentType: "application/pdf",
      },
    });
    if (response.state !== "active" || !response.upload)
      throw Error("Missing PDF reservation");
    const documentId = response.upload.id;
    objects.set(assetKey(documentId), pdf);
    await command({
      ...task,
      revision: 8,
      action: "scan",
      assetId: documentId,
    });
    await processAssets(db, env);
    await command({
      ...task,
      revision: 9,
      action: "attach",
      assetId: documentId,
    });
    await command({ ...control, revision: 10, action: "move", position: 1 });
    await command({
      ...control,
      revision: 11,
      action: "save",
      position: 1,
      answer: "The diagram shows the exit.",
    });
    const receipt = await command({
      ...control,
      revision: 12,
      action: "submit",
    });
    expect(receipt).toMatchObject({ state: "submitted" });
    expect(receipt).not.toHaveProperty("files");
    expect(await gradeSubmission(db, organizationId, start.id)).toBe(true);
    const reviewPage = await db.$transaction((tx) =>
      gradingQueue(tx, teacher, assignment.id, { filter: "review" }),
    );
    expect(reviewPage.items).toMatchObject([
      { id: start.id, status: "review" },
    ]);
    await expect(
      db.$transaction((tx) =>
        gradingQueue(tx, teacher, assignment.id, { after: randomUUID() }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await db.attemptGrade.findUniqueOrThrow({
        where: { attemptId: start.id },
      }),
    ).toMatchObject({
      dueAt: null,
      finalizedAt: null,
      breakdown: {
        items: [{ awarded: null }, { awarded: null }],
        total: null,
        percentage: null,
        passed: null,
      },
    });
    await expect(
      command({
        ...task,
        action: "discard",
        assetId: documentId,
        revision: 10,
      }),
    ).resolves.toEqual(receipt);
    await db.privateAsset.updateMany({
      where: { attemptId: start.id },
      data: { expiresAt: new Date(0) },
    });
    await processAssets(db, env);
    expect(objects.has(assetKey(assetId, true))).toBe(false);
    expect(objects.has(assetKey(failedId))).toBe(false);
    expect(objects.get(assetKey(documentId, true))).toEqual(pdf);
    expect(
      await db.examAttempt.findUnique({ where: { id: start.id } }),
    ).toMatchObject({
      answers: { "0": [documentId], "1": "The diagram shows the exit." },
    });

    const fileGrant = (actor: typeof a.actor, id: string) =>
      db.$transaction((tx) =>
        grantAnswer(tx, actor, env, assignment.id, start.id, {
          position: 0,
          id,
        }),
      );
    for (const actor of [a.actor, b.actor, learner]) {
      await expect(fileGrant(actor, documentId)).rejects.toMatchObject({
        status: 403,
      });
      await expect(
        db.$transaction((tx) =>
          reviewSubmission(tx, actor, assignment.id, start.id),
        ),
      ).rejects.toMatchObject({ status: 403 });
    }
    await expect(fileGrant(teacher, failedId)).rejects.toMatchObject({
      status: 403,
    });
    await expect(fileGrant(teacher, documentId)).resolves.toMatchObject({
      url: "https://storage.example.test/authorized",
    });
    const mark = (revision: number, awarded: number) =>
      db.$transaction((tx) =>
        reviewSubmission(tx, teacher, assignment.id, start.id, {
          revision,
          reason: "Diagram checked",
          feedback: "Clear drawing",
          question: { position: 0, awarded },
        }),
      );
    await expect(mark(0, 3)).rejects.toMatchObject({ status: 400 });
    const saves = await Promise.allSettled([mark(0, 1.5), mark(0, 1.5)]);
    expect(saves.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(saves.find((r) => r.status === "rejected")).toMatchObject({
      reason: { status: 409 },
    });
    const corrected = await mark(1, 2);
    expect(corrected).toMatchObject({
      revision: 2,
      total: null,
      percentage: null,
      items: [
        {
          feedback: "Clear drawing",
          files: [{ id: documentId, name: "work.pdf" }],
        },
        { awarded: null, response: ["The diagram shows the exit."] },
      ],
    });
    expect(corrected.history[0]).toMatchObject({
      reason: "Diagram checked",
      changes: [{ previous: 1.5, awarded: 2 }],
    });
    const metrics = () =>
      db.$transaction((tx) => analytics(tx, teacher, assignment.id));
    expect(await metrics()).toEqual({
      eligible: 1,
      started: 1,
      completed: 1,
      pending: 1,
      graded: 0,
      assessed: 0,
      passed: 0,
      average: null,
      bands: [0, 0, 0, 0, 0],
    });
    const outcomes = () =>
      db.$transaction((tx) =>
        report(tx, teacher, {
          group: "question",
          versionId: version.id,
          page: 1,
        }),
      );
    expect((await outcomes()).questions).toMatchObject([
      { number: 1, type: "file", answered: 0, omitted: 0, average: null },
      { number: 2, type: "written", answered: 0, omitted: 0, average: null },
    ]);
    const finalized = await db.$transaction((tx) =>
      reviewSubmission(tx, teacher, assignment.id, start.id, {
        revision: 2,
        reason: "Writing rubric",
        feedback: "Explain the symbols",
        question: { position: 1, awarded: 1.5 },
      }),
    );
    expect(finalized).toMatchObject({
      total: "3.5",
      maximum: "4",
      percentage: "87.50",
      revision: 3,
    });
    expect(await metrics()).toMatchObject({
      average: 87.5,
      graded: 1,
      pending: 0,
      bands: [0, 0, 0, 0, 1],
    });
    const markedQuestions = (await outcomes()).questions;
    expect(markedQuestions).toMatchObject([
      {
        number: 1,
        answered: 1,
        omitted: 0,
        full: 1,
        partial: 0,
        zero: 0,
        average: 100,
      },
      {
        number: 2,
        answered: 1,
        omitted: 0,
        full: 0,
        partial: 1,
        zero: 0,
        average: 75,
      },
    ]);
    expect(JSON.stringify(markedQuestions)).not.toMatch(
      /work\.pdf|the diagram shows|Clear drawing|Explain the symbols|assetId/i,
    );
    const learnerDashboard = () =>
      db.$transaction((tx) => activity(tx, learner));
    expect(await learnerDashboard()).toMatchObject({
      role: "learner",
      submitted: 1,
      recent: [],
    });
    expect(JSON.stringify(await learnerDashboard())).not.toMatch(
      /87\.50|feedback|average|passed|breakdown/,
    );
    const privateReceipt = await command({ ...control, action: "read" });
    expect(privateReceipt).toMatchObject({
      grading: "complete",
      release: "unreleased",
    });
    expect(JSON.stringify(privateReceipt)).not.toMatch(
      /87\.50|Explain the symbols|Clear drawing|Diagram checked/,
    );
    expect(await gradeSubmission(db, organizationId, start.id)).toBe(false);
    const publishScore = (revision: number, actor = teacher) =>
      db.$transaction((tx) =>
        publishResult(tx, actor, assignment.id, start.id, revision),
      );
    const visible = () =>
      db.$transaction((tx) => result(tx, learner, start.id));
    await expect(visible()).rejects.toMatchObject({ status: 403 });
    await expect(publishScore(3, learner)).rejects.toMatchObject({
      status: 403,
    });
    await expect(publishScore(2)).rejects.toMatchObject({ status: 409 });
    await Promise.all([publishScore(3), publishScore(3)]);
    expect(
      await db.auditEvent.count({
        where: { targetId: start.id, action: "result.released" },
      }),
    ).toBe(1);
    expect(await visible()).toMatchObject({
      score: {
        percentage: "87.50",
        items: [
          { feedback: "Clear drawing" },
          { feedback: "Explain the symbols" },
        ],
      },
    });
    expect(JSON.stringify(await visible())).not.toMatch(
      /Diagram checked|work.pdf|Drawing rubric|history|answers|revision/,
    );
    expect((await learnerDashboard()).recent).toMatchObject([
      { score: "87.50" },
    ]);
    await mark(3, 1);
    expect((await learnerDashboard()).recent).toMatchObject([
      { score: "62.50" },
    ]);
    expect((await outcomes()).questions?.[0]).toMatchObject({
      partial: 1,
      full: 0,
      average: 50,
    });
    expect(await metrics()).toMatchObject({
      average: 62.5,
      bands: [0, 0, 0, 1, 0],
    });
    expect((await visible()).score.total).toBe("2.5");
    await reconcileResults(db, env);
    expect(
      await db.notice.count({
        where: {
          userId: learner.user.id,
          message: { contains: "published result was updated" },
        },
      }),
    ).toBe(1);
    expect(
      await db.$transaction((tx) =>
        listResults(tx, learner, { assignmentId: assignment.id }),
      ),
    ).toMatchObject({
      items: [{ status: "released", best: { total: "2.5" } }],
    });
    await expect(
      db.$transaction((tx) =>
        report(tx, teacher, { group: "cohort", page: 1 }),
      ),
    ).rejects.toMatchObject({ code: "PLAN_RESTRICTED" });
    // 04:59 UTC on 9 March falls on the previous local day, before the DST change.
    await db.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: organizationId },
        data: { timezone: "America/New_York" },
      });
      await tx.assignment.update({
        where: { id: assignment.id },
        data: { startsAt: new Date("2025-03-09T04:59:59Z") },
      });
      const daily = (from: string) =>
        report(tx, teacher, { group: "month", from, to: from, page: 1 });
      const matched = await daily("2025-03-08");
      expect(matched.rows).toMatchObject([
        { label: "2025-03", eligible: 1, average: 62.5, flagged: null },
      ]);
      expect((await daily("2025-03-09")).summary).toMatchObject({
        eligible: 0,
        average: null,
      });
      await tx.assignment.update({
        where: { id: assignment.id },
        data: { startsAt: assignment.startsAt },
      });
      await tx.organization.update({
        where: { id: organizationId },
        data: { timezone: "UTC" },
      });
    });
    // The next attempt starts under the lower plan. An upgrade can then
    // restore capacity without restarting or replacing that attempt.
    const next = await command({ ...control, number: 2, action: "start" });
    expect(next.id).not.toBe(start.id);
    const nextReserve = { ...reserve, number: 2 };
    await expect(command(nextReserve)).rejects.toMatchObject({
      code: "STORAGE_LIMIT",
    });
    await db.organization.update({
      where: { id: organizationId },
      data: { planId: plan.id },
    });
    await db.plan.delete({ where: { id: lowerPlan.id } });
    const upgraded = await command(nextReserve);
    if (upgraded.state !== "active" || !upgraded.upload)
      throw Error("Missing reservation after upgrade");
    expect(upgraded.id).toBe(next.id);
    await command({
      ...control,
      number: 2,
      revision: upgraded.revision,
      action: "discard",
      assetId: upgraded.upload.id,
    });
    const camera = await db.assignment.create({
      data: {
        ...assignment,
        id: randomUUID(),
        reviewHash: randomUUID(),
        release: "immediate",
        security: "webcam",
        browserControls: ["focus"],
      },
    });
    await db.assignmentRecipient.create({
      data: {
        organizationId,
        assignmentId: camera.id,
        membershipId: member.id,
      },
    });
    const cameraControl = { ...control, confirmedControls: ["focus" as const] };
    const policy = {
      intervalSeconds: env.WEBCAM_INTERVAL_SECONDS,
      retentionHours: env.EVIDENCE_RETENTION_HOURS,
    };
    const admit = (
      confirmedCapture?: typeof policy,
      settings = env,
      action: "start" | "resume" = "start",
    ) =>
      db.$transaction((tx) =>
        exam(
          tx,
          learner,
          camera.id,
          {
            ...cameraControl,
            action,
            ...(confirmedCapture ? { confirmedCapture } : {}),
          },
          settings,
        ),
      );
    await expect(admit(policy)).rejects.toMatchObject({
      code: "EXAM_CONFLICT",
    });
    await db.plan.update({
      where: { id: plan.id },
      data: {
        capabilities: ["browserProctoring", "webcamProctoring"],
        storageLimitBytes: null,
      },
    });
    await expect(admit()).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    await expect(
      admit({ ...policy, retentionHours: policy.retentionHours + 1 }),
    ).rejects.toMatchObject({ code: "EXAM_CONFLICT" });
    expect(
      await db.examAttempt.count({ where: { assignmentId: camera.id } }),
    ).toBe(0);
    const attempt = await admit(policy);
    expect(attempt.state).toBe("active");
    await db.plan.update({
      where: { id: plan.id },
      data: { capabilities: [], storageLimitBytes: 0n },
    });
    await expect(
      admit(
        policy,
        { ...env, WEBCAM_INTERVAL_SECONDS: 120, EVIDENCE_RETENTION_HOURS: 12 },
        "resume",
      ),
    ).resolves.toMatchObject({ id: attempt.id, state: "active" });
    const scope = {
      attemptId: attempt.id,
      clientId: control.clientId,
      expectedUserId: learner.user.id,
    };
    const requestStill = {
      ...scope,
      action: "reserve" as const,
      bytes: image.length,
      contentType: "image/png" as const,
    };
    const send = (
      input: Parameters<typeof submitEvidence>[4],
      actor = learner,
    ) =>
      db.$transaction((tx) => submitEvidence(tx, actor, env, camera.id, input));
    const denied = { code: "ACCESS_DENIED" };

    await expect(
      send({ ...requestStill, clientId: randomUUID() }),
    ).rejects.toMatchObject(denied);
    await expect(
      send(requestStill, { ...learner, id: randomUUID() }),
    ).rejects.toMatchObject(denied);
    const upload = await send(requestStill);
    await expect(send(requestStill)).rejects.toMatchObject({
      status: 429,
      code: "EVIDENCE_INTERVAL",
      retryAfterSeconds: expect.any(Number),
    });
    const where = { id: upload.id };
    objects.set(assetKey(upload.id), image);
    const submit = { ...scope, action: "submit" as const, assetId: upload.id };
    await expect(send(submit)).resolves.toEqual(await send(submit));
    const list = () =>
      db.$transaction((tx) =>
        timeline(tx, teacher, camera.id, { membershipId: member.id }),
      );
    await db.plan.update({
      where: { id: plan.id },
      data: { capabilities: ["browserProctoring", "webcamProctoring"] },
    });
    expect((await list()).items).toEqual([]);
    await processAssets(db, env);
    const stored = await db.privateAsset.findUniqueOrThrow({ where });
    expect(stored).toMatchObject({
      state: "ready",
      bytes: objects.get(assetKey(upload.id, true))?.length,
    });
    expect(+stored.expiresAt - +stored.createdAt).toBe(
      env.EVIDENCE_RETENTION_HOURS * 3600000,
    );
    const signal = stored.evidenceSignalId;
    if (!signal) throw Error("Missing private evidence link");
    const items = (await list()).items;
    expect(items).toMatchObject([
      {
        kind: "snapshot",
        id: signal,
        evidenceExpiresAt: stored.expiresAt.toISOString(),
      },
    ]);
    expect(JSON.stringify(items)).not.toContain("https:");
    const grant = (actor: typeof a.actor, id = camera.id) =>
      db.$transaction((tx) => evidenceAccess(tx, actor, env, id, signal));
    for (const actor of [learner, a.actor, b.actor])
      await expect(grant(actor)).rejects.toMatchObject(denied);
    await expect(grant(teacher, assignment.id)).rejects.toMatchObject(denied);
    await expect(
      db.$transaction((tx) => assetStatus(tx, learner, env, upload.id)),
    ).rejects.toThrow();
    await expect(
      db.$transaction((tx) => deleteAsset(tx, learner, upload.id)),
    ).rejects.toThrow();
    await expect(grant(teacher)).resolves.toEqual({
      seconds: 30,
      url: "https://storage.example.test/authorized",
    });
    expect(
      await db.auditEvent.count({
        where: {
          targetId: signal,
          action: "evidence.accessGranted",
          actorId: teacher.user.id,
        },
      }),
    ).toBe(1);
    await db.privateAsset.update({
      where,
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(grant(teacher)).rejects.toMatchObject(denied);
    expect((await list()).items[0]).not.toHaveProperty("evidenceExpiresAt");
    await processAssets(db, env);
    expect(objects.has(assetKey(upload.id, true))).toBe(false);
    expect(await db.privateAsset.findUnique({ where })).toBeNull();
    expect((await list()).items).toMatchObject([{ id: signal }]);
    expect(
      await db.auditEvent.count({
        where: { targetId: signal, action: "evidence.expired" },
      }),
    ).toBe(1);
    await concurrentEvidence(db, env, a.actor, camera.id, plan.id, {
      image,
      objects,
      blockedDeletes,
    });
    // Advance only the test clock while storage accepts the re-encoded still.
    const late = await send(requestStill);
    objects.set(assetKey(late.id), image);
    await send({ ...submit, assetId: late.id });
    const lateWhere = { id: late.id };
    const expiresAt = new Date(Date.now() + 30000);
    await db.privateAsset.update({ where: lateWhere, data: { expiresAt } });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      onWrite.mockImplementation((key) => {
        if (key === assetKey(late.id, true)) vi.setSystemTime(+expiresAt + 1);
      });
      await processAssets(db, env);
      expect(objects.has(assetKey(late.id, true))).toBe(true);
      expect(
        await db.privateAsset.findUnique({ where: lateWhere }),
      ).toMatchObject({ state: "scanning", evidenceSignalId: null });
      await processAssets(db, env);
      expect(await db.privateAsset.findUnique({ where: lateWhere })).toBeNull();
      expect(objects.has(assetKey(late.id))).toBe(false);
      expect(objects.has(assetKey(late.id, true))).toBe(false);
    } finally {
      onWrite.mockReset();
      vi.useRealTimers();
    }
    expect((await list()).items).toMatchObject([{ id: signal }]);
    const current = await db.examAttempt.findUniqueOrThrow({
      where: { id: attempt.id },
    });
    const takeover = {
      ...cameraControl,
      action: "resume" as const,
      clientId: randomUUID(),
      revision: current.revision,
      confirmedCapture: policy,
    };
    await db.$transaction((tx) => exam(tx, learner, camera.id, takeover, env));
    await expect(
      db.$transaction((tx) =>
        exam(tx, learner, camera.id, { ...control, action: "read" }, env),
      ),
    ).rejects.toMatchObject(denied);
    await expect(send(requestStill)).rejects.toMatchObject(denied);
    const share = (enabled: boolean, actor = teacher) =>
      db.$transaction((tx) =>
        setReview(tx, actor, assignment.id, start.id, enabled),
      );
    expect((await visible()).review).toBeNull();
    await db.$transaction((tx) => stop(tx, teacher, assignment.id, "close"));
    await expect(share(true)).rejects.toMatchObject({ status: 409 });
    await db.$transaction((tx) => stop(tx, teacher, camera.id, "close"));
    await expect(share(true, learner)).rejects.toMatchObject({ status: 403 });
    await share(true);
    const withAnswers = await visible();
    expect(withAnswers.review?.[1]).toEqual({
      prompt: "Explain your drawing",
      response: ["The diagram shows the exit."],
    });
    expect(JSON.stringify(withAnswers)).not.toContain(documentId);
    await share(false);
    expect((await visible()).review).toBeNull();
    expect(await gradeSubmission(db, organizationId, attempt.id)).toBe(true);
    expect(
      await db.$transaction((tx) => result(tx, learner, attempt.id)),
    ).toMatchObject({ score: { total: "0" } });
    expect((await outcomes()).questions).toMatchObject([
      { answered: 1, omitted: 1, partial: 1, zero: 1, average: 25 },
      { answered: 1, omitted: 1, partial: 1, zero: 1, average: 37.5 },
    ]);
    await checkShuffledOutcomes(db, teacher, assignment, member.id);
  } finally {
    await deps.close();
  }
}, 30000);

function testDocument(extra = "") {
  let body = "%PDF-1.4\n";
  const offsets = [];
  for (const dict of [
    "/Type /Catalog /Pages 2 0 R " + extra,
    "/Type /Pages /Kids [3 0 R] /Count 1",
    "/Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << >>",
  ]) {
    offsets.push(body.length);
    body += offsets.length + " 0 obj\n<< " + dict + " >>\nendobj\n";
  }
  const start = body.length;
  body += "xref\n0 4\n0000000000 65535 f \n";
  for (const offset of offsets)
    body += String(offset).padStart(10, "0") + " 00000 n \n";
  return Buffer.from(
    body +
      "trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n" +
      start +
      "\n%%EOF\n",
  );
}
