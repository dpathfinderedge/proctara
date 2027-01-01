import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { Actor, Tx } from "../src/identity/tenancy.js";
import { investigate, lookupRecord } from "../src/identity/platform-support.js";

// Reuse the isolated directory transaction and its activity and payment fixtures.
export async function checkSupport(
  tx: Tx,
  actor: Actor,
  organizationId: string,
  receiptId: string,
) {
  const other = await tx.organization.create({
    data: {
      name: "Other support fixture",
      registrationKey: randomUUID(),
      createdBy: actor.user.id,
    },
    select: { id: true },
  });
  const now = Date.now();
  const expiresAt = new Date(now + 3600000);
  const earlier = new Date(now - 3600000);
  const owner = await tx.membership.findFirstOrThrow({
    where: { organizationId, role: "instructor" },
    select: { id: true },
  });
  const attempt = await tx.examAttempt.findFirstOrThrow({
    where: { organizationId, deadline: { gt: new Date() } },
    select: { id: true },
  });
  const elapsed = await tx.examAttempt.findFirstOrThrow({
    where: { organizationId, deadline: { lt: new Date() } },
    select: { id: true },
  });
  const base = {
    organizationId,
    membershipId: owner.id,
    role: "instructor" as const,
    sessionId: actor.id,
    input: { sensitive: "private-filter" },
    expiresAt,
  };
  const queued = await tx.reportExport.create({
    data: {
      ...base,
      requestKey: randomUUID(),
      attempts: 1,
      dueAt: new Date(now + 60000),
    },
  });
  const failed = await tx.reportExport.create({
    data: {
      ...base,
      requestKey: randomUUID(),
      state: "failed",
      issue: "limit",
      attempts: 1,
    },
  });
  const expired = await tx.reportExport.create({
    data: {
      ...base,
      requestKey: randomUUID(),
      createdAt: earlier,
      expiresAt: new Date(now - 1000),
      state: "ready",
    },
  });
  await tx.invitation.create({
    data: {
      organizationId,
      role: "learner",
      email: "private@example.test",
      digest: randomUUID(),
      expiresAt,
    },
  });
  await tx.invitation.create({
    data: {
      organizationId,
      role: "learner",
      email: "closed@example.test",
      digest: randomUUID(),
      expiresAt,
      closedAt: new Date(),
    },
  });
  const overview = await investigate(tx, actor, organizationId, "test");
  expect(overview).toMatchObject({
    id: organizationId,
    state: "active",
    invitations: 1,
    live: 1,
    finalizationDue: 3,
    exportsPending: 1,
    exportsFailed: 1,
    settled: 21,
    expiryDueSince: null,
    sandbox: {
      checkoutReviews: 1,
      renewalReviews: 1,
      invoiceReviews: 1,
      nextCheck: null,
    },
  });
  expect(overview.oldestDeadline).not.toBeNull();
  expect(overview.latestPayment).not.toBeNull();
  for (const environment of ["production", "staging"] as const)
    expect(
      (await investigate(tx, actor, organizationId, environment)).sandbox,
    ).toBeNull();
  expect(await investigate(tx, actor, other.id, "development")).toMatchObject({
    settled: 0,
    invitations: 0,
    live: 0,
    oldestDeadline: null,
    finalizationDue: 0,
    exportsPending: 0,
    exportsFailed: 0,
    sandbox: { checkoutReviews: 0, renewalReviews: 0, invoiceReviews: 0 },
  });
  const find = async (kind: string, reference: string, id = organizationId) =>
    (await lookupRecord(tx, actor, id, { kind, reference })).record;
  expect(await find("export", expired.id)).toBeNull();
  expect(await find("export", failed.id)).toMatchObject({
    state: "failed",
    retryAt: null,
    issue: "limit",
  });
  expect(await find("export", queued.id)).toMatchObject({
    state: "queued",
    attempts: 1,
    retryAt: queued.dueAt.toISOString(),
  });
  expect(await find("attempt", attempt.id.toUpperCase())).toMatchObject({
    state: "live",
    finishedAt: null,
  });
  expect(await find("attempt", elapsed.id)).toMatchObject({
    state: "due",
    finishedAt: null,
  });
  await tx.examAttempt.update({
    where: { id: elapsed.id },
    data: { finishedAt: new Date(), outcome: "expired" },
  });
  expect(await find("attempt", elapsed.id)).toMatchObject({
    state: "submitted",
    finishedAt: expect.any(String),
  });
  const views: unknown[] = [overview];
  for (const [kind, id] of [
    ["receipt", receiptId],
    ["attempt", attempt.id],
    ["export", queued.id],
  ] as const) {
    const matched = await find(kind, id);
    expect(matched?.kind).toBe(kind);
    views.push(matched);
    expect(await find(kind, id, other.id)).toBeNull();
    expect(await find(kind, randomUUID())).toBeNull();
  }
  const payload = JSON.stringify(views);
  expect(payload).not.toMatch(
    /@example|private|contactEmail|sessionId|requestKey|answers|fileName|signalId|customerId|issueText|providerId|sealedCode|invoiceCode|assignmentId|membershipId|reference|evidence|url|breakdown/i,
  );
  for (const secret of [
    actor.id,
    queued.id,
    queued.requestKey,
    attempt.id,
    owner.id,
    receiptId,
  ])
    expect(payload).not.toContain(secret);
  await expect(investigate(tx, actor, "invalid", "test")).rejects.toThrow();
  await expect(
    investigate(tx, actor, randomUUID(), "test"),
  ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  await expect(find("attempt", attempt.id, randomUUID())).rejects.toMatchObject(
    { code: "ACCESS_DENIED" },
  );
  for (const invalid of [
    { kind: "attempt", reference: "unknown" },
    { kind: "user", reference: actor.id },
    { kind: "export", reference: queued.id, organizationId: other.id },
  ])
    await expect(
      lookupRecord(tx, actor, organizationId, invalid),
    ).rejects.toThrow();
  const audits = await tx.auditEvent.findMany({
    where: {
      actorId: actor.user.id,
      action: { startsWith: "platform.support." },
    },
    select: { organizationId: true, targetId: true, action: true },
    take: 30,
  });
  expect(
    audits.every(
      (e) =>
        e.organizationId === null &&
        [organizationId, other.id].includes(e.targetId),
    ),
  ).toBe(true);
  for (const kind of ["attempt", "export", "receipt"]) {
    expect(audits).toContainEqual({
      organizationId: null,
      targetId: organizationId,
      action: "platform.support." + kind + ".matched",
    });
    expect(audits).toContainEqual({
      organizationId: null,
      targetId: other.id,
      action: "platform.support." + kind + ".missing",
    });
  }
  expect(
    audits.filter(
      (e) =>
        e.action === "platform.support.viewed" && e.targetId === organizationId,
    ),
  ).toHaveLength(4);
  expect(
    await tx.reportExport.findUnique({ where: { id: queued.id } }),
  ).toEqual(queued);
}
