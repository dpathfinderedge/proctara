import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { platformUsage } from "../src/identity/platform-usage.js";
import { billingUsage } from "../src/billing/overview.js";
import type { Actor, Tx } from "../src/identity/tenancy.js";

export async function checkUsage(
  tx: Tx,
  actor: Actor,
  organizationId: string,
  membershipId: string,
  marker: string,
) {
  const read = (input: unknown) => platformUsage(tx, actor, input);
  for (const input of [
    { days: "0" },
    { days: "31" },
    { days: 7 },
    { sort: "answers" },
    { q: ["a"] },
    { page: "0" },
    { tier: "unknown" },
    { userId: actor.user.id },
  ])
    await expect(read(input)).rejects.toThrow();
  const now = new Date();
  const first = new Date(now);
  first.setUTCHours(0, 0, 0, 0);
  first.setUTCDate(first.getUTCDate() - 6);
  const later = new Date(now.getTime() + 3600000);
  const teacher = randomUUID();
  const inactive = randomUUID();
  for (const id of [teacher, inactive])
    await tx.user.create({
      data: { id, email: id + "@example.test", name: "Private name" },
    });
  const instructor = await tx.membership.create({
    data: { organizationId, userId: teacher, role: "instructor" },
  });
  await tx.membership.create({
    data: { organizationId, userId: inactive, role: "learner", active: false },
  });
  const base = {
    organizationId,
    ownerId: instructor.id,
    title: "Private exam title",
    durationMinutes: 60,
    shuffleQuestions: false,
    shuffleOptions: false,
  };
  const draft = await tx.assessmentDraft.create({ data: base });
  await tx.assessmentDraft.create({ data: { ...base, archivedAt: now } });
  const version = await tx.assessmentVersion.create({
    data: {
      organizationId,
      draftId: draft.id,
      number: 1,
      revision: 1,
      settings: {},
      questions: [{ answer: "private key" }],
      questionCount: 1,
      totalMarks: 1,
    },
  });
  const attempt = async (
    security: string,
    startedAt: Date,
    evidenceEnabled = false,
  ) => {
    const assignment = await tx.assignment.create({
      data: {
        organizationId,
        versionId: version.id,
        startsAt: new Date(first.getTime() - 86400000),
        endsAt: later,
        attemptLimit: 1,
        instructions: "Private instructions",
        navigation: "free",
        security,
        browserControls: security === "standard" ? [] : ["focus"],
        release: "manual",
        reviewHash: randomUUID(),
      },
    });
    const key = { organizationId, membershipId, assignmentId: assignment.id };
    await tx.assignmentRecipient.create({ data: key });
    const deadline = new Date(startedAt.getTime() + 3600000);
    return tx.examAttempt.create({
      data: {
        ...key,
        startedAt,
        deadline,
        durationEnd: deadline,
        number: 1,
        sequence: [],
        answers: { private: "response" },
        evidenceEnabled,
        clientId: randomUUID(),
        sessionId: randomUUID(),
      },
    });
  };
  await attempt("standard", new Date(first.getTime() - 1));
  await attempt("browser", first);
  await attempt("webcam", new Date(first.getTime() + 86400000));
  const current = await attempt("webcam", now, true);
  const asset = {
    organizationId,
    ownerId: teacher,
    contentType: "image/jpeg",
    bytes: 512,
    uploadBytes: 512,
    expiresAt: later,
  };
  await tx.privateAsset.create({
    data: { ...asset, purpose: "evidence", attemptId: current.id },
  });
  const image = await tx.privateAsset.create({
    data: {
      ...asset,
      draftId: draft.id,
      purpose: "question",
      state: "ready",
      quarantineCleaned: true,
    },
  });
  await tx.privateAsset.create({
    data: {
      ...asset,
      draftId: draft.id,
      purpose: "question",
      sourceId: image.id,
      state: "ready",
      quarantineCleaned: true,
    },
  });
  const detail = await read({
    q: organizationId.toUpperCase(),
    days: "7",
    tier: "custom",
  });
  expect(detail.total).toBe(1);
  expect(detail.current).toMatchObject({
    ...(await billingUsage(tx, organizationId, new Date(detail.asOf))),
    members: 2,
    learners: 1,
    instructors: 1,
    assessments: 1,
    concurrentAttempts: 1,
    storage: "1024",
    evidenceBytes: "512",
  });
  expect(detail.items).toMatchObject([
    {
      id: organizationId,
      usage: detail.current,
      starts: 3,
      monitored: 3,
      webcam: 1,
      limits: { members: 7, storage: "9007199254740993", cohorts: null },
    },
  ]);
  expect(detail.daily).toHaveLength(7);
  expect(detail.daily[0]).toEqual({
    date: first.toISOString().slice(0, 10),
    starts: 1,
    monitored: 1,
    webcam: 0,
  });
  expect(detail.daily[1]).toMatchObject({ starts: 1, monitored: 1, webcam: 0 });
  expect(detail.daily[2]).toMatchObject({ starts: 0, monitored: 0, webcam: 0 });
  expect(detail.daily[6]).toMatchObject({ starts: 1, monitored: 1, webcam: 1 });
  expect(JSON.stringify(detail)).not.toMatch(
    /private|@example|userId|assignmentId|membershipId|ownerId|assetId|attemptId|answers|signalId|sessionId/i,
  );
  const report = await read({ q: marker, days: "90" });
  expect(report.total).toBe(21);
  expect(report.daily).toHaveLength(90);
  expect(report.items).toHaveLength(20);
  expect(report.items[0]).toMatchObject({
    id: organizationId,
    starts: 4,
    monitored: 3,
    webcam: 1,
  });
  for (const sort of ["learners", "storage"]) {
    const ordered = await read({ q: marker, sort });
    expect(ordered.items[0]?.id).toBe(organizationId);
    expect(ordered.daily).toHaveLength(30);
  }
  const second = await read({ q: marker, page: "2", days: "90" });
  expect(second.items).toHaveLength(1);
  expect(
    new Set([...report.items, ...second.items].map((item) => item.id)).size,
  ).toBe(21);
  expect(second.current).toEqual(detail.current);
  expect(second.daily).toEqual(report.daily);
  const none = await read({ q: organizationId, tier: "free" });
  expect(none).toMatchObject({
    items: [],
    total: 0,
    current: { storage: "0", learners: 0 },
  });
  expect(none.daily.every((d) => d.starts === 0)).toBe(true);
  const events = await tx.auditEvent.findMany({
    where: { action: "platform.usage.viewed", actorId: actor.user.id },
    select: { targetId: true },
    take: 10,
  });
  expect(events).toHaveLength(6);
  expect(events.filter((e) => e.targetId === "report")).toHaveLength(5);
  expect(events).toContainEqual({ targetId: organizationId });
}
