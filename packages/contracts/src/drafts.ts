import { z } from "zod";
import { listQuery } from "./organization.js";

export const draftQuery = listQuery.extend({
  archived: z.enum(["true", "false"]).default("false"),
});
export const draftCreate = z.strictObject({
  title: z.string().trim().min(1).max(160),
});
export const draftRevision = z.strictObject({ revision: z.int().positive() });
export const draftSettings = draftCreate.extend({
  instructions: z.string().trim().max(3000),
  durationMinutes: z.int().min(1).max(1440),
  passingPercent: z.int().min(0).max(100).nullable(),
  shuffleQuestions: z.boolean(),
  shuffleOptions: z.boolean(),
});
export const draftEdit = draftSettings.extend(draftRevision.shape);
export const draftRow = draftEdit.extend({
  id: z.uuid(),
  updatedAt: z.iso.datetime(),
  archivedAt: z.iso.datetime().nullable(),
});
export const draftPage = z.strictObject({
  items: z.array(draftRow),
  next: z.uuid().nullable(),
});
