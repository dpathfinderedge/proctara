import type { z } from "zod";
import type { draftEdit, draftQuery } from "@proctara/contracts";
import { audit, workspace, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";

import { questionSheet, fileLimits, type questionEdit } from "./questions.js";

export async function readQuestions(tx: Tx, actor: Actor, id: string) {
  const { scope } = await author(tx, actor);
  const row = await tx.assessmentDraft.findFirst({
    where: { ...scope, id, archivedAt: null },
    select: { revision: true, questions: true },
  });
  if (!row) throw denied();
  return questionSheet.parse({ ...row, limits: fileLimits });
}

const fields = {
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

async function author(tx: Tx, actor: Actor) {
  const member = await workspace(tx, actor, actor.activeOrganizationId);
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

export async function createDraft(tx: Tx, actor: Actor, title: string) {
  const { scope, org } = await author(tx, actor);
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
  if (change.action === "delete") {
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
