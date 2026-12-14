import { z } from "zod";
import { draftSettings, versionSummary } from "@proctara/contracts";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { author, summaryFields } from "./drafts.js";
import { publicationQuestions, fileLimits } from "./questions.js";

const questionsSchema = publicationQuestions(fileLimits);
export const versionDetail = versionSummary.extend({
  settings: draftSettings,
  questions: questionsSchema,
});

export async function publish(
  tx: Tx,
  actor: Actor,
  id: string,
  revision: number,
) {
  const { scope } = await author(tx, actor);
  const draft = await tx.assessmentDraft.findFirst({
    where: { ...scope, id, archivedAt: null },
    select: {
      revision: true,
      title: true,
      instructions: true,
      durationMinutes: true,
      passingPercent: true,
      shuffleQuestions: true,
      shuffleOptions: true,
      questions: true,
      versions: { orderBy: { number: "desc" }, take: 1, select: summaryFields },
    },
  });
  if (!draft) throw denied();
  if (draft.revision !== revision)
    throw new IdentityError(
      409,
      "STALE_DRAFT",
      "Reload this assessment before publishing.",
    );
  const { versions, questions: raw, revision: source, ...settings } = draft;
  const latest = versions[0];
  // A retry for the same saved revision returns its original publication.
  if (latest?.revision === source) return latest;
  const result = questionsSchema.safeParse(raw);
  if (!result.success)
    throw new IdentityError(
      422,
      "INVALID_ASSESSMENT",
      "Save at least one valid question before publishing.",
    );
  const questions = result.data;
  const ids = [
    ...new Set(questions.flatMap((q) => (q.image ? [q.image.id] : []))),
  ];
  if (ids.length) {
    const where = {
      organizationId: scope.organizationId,
      draftId: id,
      ownerId: actor.user.id,
      purpose: "question",
      state: "ready",
      attached: true,
      id: { in: ids },
    };
    if ((await tx.privateAsset.count({ where })) !== ids.length)
      throw new IdentityError(
        409,
        "IMAGE_UNAVAILABLE",
        "Check the images before publishing.",
      );
    await tx.privateAsset.updateMany({
      where: { ...where, published: false },
      data: { published: true },
    });
  }
  const row = await tx.assessmentVersion.create({
    data: {
      organizationId: scope.organizationId,
      draftId: id,
      revision,
      number: (latest?.number ?? 0) + 1,
      settings: draftSettings.parse(settings),
      questions,
      questionCount: questions.length,
      totalMarks: questions.reduce((sum, q) => sum + q.marks, 0),
    },
    select: summaryFields,
  });
  await audit(
    tx,
    actor.user.id,
    scope.organizationId,
    "assessment.published",
    row.id,
  );
  return row;
}

export async function history(
  tx: Tx,
  actor: Actor,
  id: string,
  before?: number,
) {
  const { scope } = await author(tx, actor);
  const draft = await tx.assessmentDraft.findFirst({
    where: { ...scope, id },
    select: {
      versions: {
        where: before ? { number: { lt: before } } : {},
        orderBy: { number: "desc" },
        take: 21,
        select: summaryFields,
      },
    },
  });
  if (!draft) throw denied();
  return {
    items: draft.versions.slice(0, 20),
    next:
      draft.versions.length > 20 ? (draft.versions[19]?.number ?? null) : null,
  };
}
export async function version(
  tx: Tx,
  actor: Actor,
  id: string,
  versionId: string,
) {
  const { scope } = await author(tx, actor);
  const row = await tx.assessmentVersion.findFirst({
    where: {
      id: versionId,
      draftId: id,
      organizationId: scope.organizationId,
      draft: scope,
    },
    select: { ...summaryFields, settings: true, questions: true },
  });
  if (!row) throw denied();
  return {
    ...row,
    settings: draftSettings.parse(row.settings),
    questions: questionsSchema.parse(row.questions),
  };
}
