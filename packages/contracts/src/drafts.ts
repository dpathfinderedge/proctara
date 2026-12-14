import { z } from "zod";
import { listQuery } from "./organization.js";

export const draftQuery = listQuery.extend({
  archived: z.enum(["true", "false"]).default("false"),
});
export const draftCreate = z.strictObject({
  title: z.string().trim().min(1).max(160),
});
export const draftRevision = z.strictObject({ revision: z.int().positive() });
export const duplicateDraftInput = draftCreate.extend(draftRevision.shape);
export const draftSettings = draftCreate.extend({
  instructions: z.string().trim().max(3000),
  durationMinutes: z.int().min(1).max(1440),
  passingPercent: z.int().min(0).max(100).nullable(),
  shuffleQuestions: z.boolean(),
  shuffleOptions: z.boolean(),
});
export const draftEdit = draftSettings.extend(draftRevision.shape);
export const versionSummary = draftRevision.extend({
  id: z.uuid(),
  number: z.int().positive(),
  publishedAt: z.iso.datetime(),
  questionCount: z.int().positive(),
  totalMarks: z.number().positive(),
});
export const versionPage = z.strictObject({
  items: z.array(versionSummary),
  next: z.int().positive().nullable(),
});
export const draftRow = draftEdit.extend({
  id: z.uuid(),
  versions: z.array(versionSummary).max(1),
  updatedAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
});
export const draftPage = z.strictObject({
  items: z.array(draftRow),
  next: z.uuid().nullable(),
});

export const oversightQuery = listQuery.extend({
  status: z.enum(["all", "draft", "published", "archived"]).default("all"),
});
export const oversightPage = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      title: z.string(),
      instructor: z.string(),
      status: z.enum(["draft", "published", "archived"]),
      latest: z
        .strictObject({
          number: z.int().positive(),
          publishedAt: z.iso.datetime(),
          questionCount: z.int().positive(),
        })
        .nullable(),
    }),
  ),
  next: z.uuid().nullable(),
});
