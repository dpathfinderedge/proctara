import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type {
  draftEdit,
  draftQuery,
  duplicateDraftInput,
} from "@proctara/contracts";
import {
  audit,
  readWorkspace,
  workspace,
  type Actor,
  type Tx,
} from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";

import { questionSheet, fileLimits, questionEdit } from "./questions.js";

export async function readQuestions(tx: Tx, actor: Actor, id: string) {
  const { scope } = await author(tx, actor);
  const row = await tx.assessmentDraft.findFirst({
    where: { ...scope, id, archivedAt: null },
    select: { revision: true, questions: true },
  });
  if (!row) throw denied();
  return questionSheet.parse({ ...row, limits: fileLimits });
}

export const summaryFields = {
  id: true,
  number: true,
  revision: true,
  publishedAt: true,
  questionCount: true,
  totalMarks: true,
} as const;
const fields = {
  versions: { orderBy: { number: "desc" }, take: 1, select: summaryFields },
  id: true,
  title: true,
  instructions: true,
  durationMinutes: true,
  passingPercent: true,
  shuffleQuestions: true,
  shuffleOptions: true,
  revision: true,
  archivedAt: true,
  updatedAt: true,
} as const;

export async function author(tx: Tx, actor: Actor) {
  return instructor(await workspace(tx, actor, actor.activeOrganizationId));
}

// For monitoring reads made in one repeatable-read snapshot. Mutations
// must still use author() to serialize membership and ownership changes.
export async function readAuthor(tx: Tx, actor: Actor) {
  if (!actor.activeOrganizationId) throw denied();
  return instructor(await readWorkspace(tx, actor, actor.activeOrganizationId));
}

function instructor(member: Awaited<ReturnType<typeof readWorkspace>>) {
  if (member.role !== "instructor" || member.removedAt) throw denied();
  return {
    scope: { organizationId: member.organizationId, ownerId: member.id },
    org: member.organization,
  };
}

export async function listDrafts(
  tx: Tx,
  actor: Actor,
  query: z.infer<typeof draftQuery>,
) {
  const { scope } = await author(tx, actor);
  const rows = await tx.assessmentDraft.findMany({
    where: {
      ...scope,
      archivedAt: query.archived === "true" ? { not: null } : null,
      ...(query.after ? { id: { gt: query.after } } : {}),
      ...(query.q ? { title: { contains: query.q, mode: "insensitive" } } : {}),
    },
    orderBy: { id: "asc" },
    take: 21,
    select: fields,
  });
  return {
    items: rows.slice(0, 20),
    next: rows.length > 20 ? (rows[19]?.id ?? null) : null,
  };
}

async function ensureCapacity(
  tx: Tx,
  org: { id: string; plan: { assessmentLimit: number | null } },
) {
  const limit = org.plan.assessmentLimit;
  if (
    limit !== null &&
    (await tx.assessmentDraft.count({
      where: { organizationId: org.id, archivedAt: null },
    })) >= limit
  )
    throw new IdentityError(
      409,
      "ASSESSMENT_LIMIT",
      "Your organization has reached its active assessment limit.",
    );
}

export async function duplicateDraft(
  tx: Tx,
  actor: Actor,
  id: string,
  input: z.infer<typeof duplicateDraftInput>,
) {
  const { scope, org } = await author(tx, actor);
  const original = await tx.assessmentDraft.findFirst({
    where: { ...scope, id, archivedAt: null },
    select: {
      revision: true,
      questions: true,
      instructions: true,
      durationMinutes: true,
      passingPercent: true,
      shuffleQuestions: true,
      shuffleOptions: true,
    },
  });
  if (!original) throw denied();
  if (original.revision !== input.revision)
    throw new IdentityError(
      409,
      "STALE_DRAFT",
      "This assessment changed. Reload before making a copy.",
    );
  await ensureCapacity(tx, org);
  const { questions: raw, revision, ...settings } = original;
  const { questions } = questionEdit.parse({ revision, questions: raw });
  const ids = [
    ...new Set(questions.flatMap((q) => (q.image ? [q.image.id] : []))),
  ];
  const draftId = randomUUID();
  const replacements = new Map(ids.map((id) => [id, randomUUID()]));
  function copyId(id: string) {
    const replacement = replacements.get(id);
    if (!replacement) throw denied();
    return replacement;
  }
  const copied = questions.map((q) =>
    q.image ? { ...q, image: { ...q.image, id: copyId(q.image.id) } } : q,
  );
  const row = await tx.assessmentDraft.create({
    data: {
      id: draftId,
      ...scope,
      ...settings,
      title: input.title,
      questions: copied,
    },
    select: fields,
  });
  if (ids.length) {
    const assets = await tx.privateAsset.findMany({
      where: {
        organizationId: scope.organizationId,
        ownerId: actor.user.id,
        draftId: id,
        purpose: "question",
        id: { in: ids },
        state: "ready",
        attached: true,
      },
      select: {
        id: true,
        sourceId: true,
        bytes: true,
        contentType: true,
        uploadBytes: true,
      },
    });
    if (assets.length !== ids.length)
      throw new IdentityError(
        409,
        "IMAGE_UNAVAILABLE",
        "Check the original images before making a copy.",
      );
    await tx.privateAsset.createMany({
      data: assets.map((asset) => ({
        ...asset,
        id: copyId(asset.id),
        sourceId: asset.sourceId ?? asset.id,
        organizationId: scope.organizationId,
        ownerId: actor.user.id,
        draftId,
        purpose: "question",
        state: "ready",
        attached: true,
        quarantineCleaned: true,
        expiresAt: new Date(),
      })),
    });
  }
  await audit(
    tx,
    actor.user.id,
    scope.organizationId,
    "assessment.duplicated",
    row.id,
  );
  return row;
}

export async function createDraft(tx: Tx, actor: Actor, title: string) {
  const { scope, org } = await author(tx, actor);
  await ensureCapacity(tx, org);
  const row = await tx.assessmentDraft.create({
    data: {
      ...scope,
      title,
      durationMinutes: org.defaultDurationMinutes,
      shuffleQuestions: org.defaultShuffle,
      shuffleOptions: org.defaultShuffle,
    },
    select: fields,
  });
  await audit(tx, actor.user.id, org.id, "assessment.created", row.id);
  return row;
}

type Change =
  | { action: "questions"; input: z.infer<typeof questionEdit> }
  | { action: "edit"; input: z.infer<typeof draftEdit> }
  | { action: "archive" | "delete"; revision: number };
export async function changeDraft(
  tx: Tx,
  actor: Actor,
  id: string,
  change: Change,
) {
  const { scope } = await author(tx, actor);
  const where = { ...scope, id, archivedAt: null };
  const current = await tx.assessmentDraft.findFirst({
    where,
    select: { revision: true },
  });
  if (!current) throw denied();
  if (
    current.revision !==
    ("input" in change ? change.input.revision : change.revision)
  )
    throw new IdentityError(
      409,
      "STALE_DRAFT",
      "This draft changed. Reload it before continuing.",
    );
  if (
    change.action === "archive" &&
    (await tx.assignment.findFirst({
      where: {
        organizationId: scope.organizationId,
        version: { draftId: id },
        OR: [
          { endsAt: { gt: new Date() } },
          { extendedUntil: { gt: new Date() } },
        ],
        cancelledAt: null,
        closedAt: null,
      },
      select: { id: true },
    }))
  )
    throw new IdentityError(
      409,
      "OPEN_ASSIGNMENTS",
      "Close or cancel open assignments before archiving.",
    );
  const images = {
    organizationId: scope.organizationId,
    draftId: id,
    purpose: "question",
  };
  if (change.action === "questions") {
    // One asset may still be in use after duplicating or removing a question.
    const ids = [
      ...new Set(
        change.input.questions.flatMap((q) => (q.image ? [q.image.id] : [])),
      ),
    ];
    const now = new Date();
    if (ids.length) {
      const linked = await tx.privateAsset.updateMany({
        where: {
          ...images,
          ownerId: actor.user.id,
          id: { in: ids },
          state: "ready",
          OR: [{ attached: true }, { expiresAt: { gt: now } }],
        },
        data: { attached: true },
      });
      if (linked.count !== ids.length)
        throw new IdentityError(
          409,
          "IMAGE_UNAVAILABLE",
          "Wait for image checks to finish or remove unavailable images before saving.",
        );
    }
    await tx.privateAsset.updateMany({
      where: {
        ...images,
        published: false,
        attached: true,
        id: { notIn: ids },
      },
      data: { attached: false, expiresAt: new Date(now.getTime() + 3600000) },
    });
  }
  if (change.action === "delete") {
    if (
      await tx.assessmentVersion.findFirst({
        where: { draftId: id, organizationId: scope.organizationId },
        select: { id: true },
      })
    )
      throw new IdentityError(
        409,
        "PUBLISHED_ASSESSMENT",
        "Archive published assessments to preserve their history.",
      );
    await tx.privateAsset.updateMany({
      where: images,
      data: {
        draftId: null,
        attached: false,
        state: "deleted",
        expiresAt: new Date(Date.now() + 300000),
      },
    });
    await tx.assessmentDraft.delete({ where });
    await audit(
      tx,
      actor.user.id,
      scope.organizationId,
      "assessment.deleted",
      id,
    );
    return { id };
  }
  const row = await tx.assessmentDraft.update({
    where,
    data: {
      ...("input" in change ? change.input : { archivedAt: new Date() }),
      revision: { increment: 1 },
    },
    select: fields,
  });
  await audit(
    tx,
    actor.user.id,
    scope.organizationId,
    change.action === "questions"
      ? "assessment.questions.updated"
      : change.action === "edit"
        ? "assessment.updated"
        : "assessment.archived",
    id,
  );
  return row;
}
