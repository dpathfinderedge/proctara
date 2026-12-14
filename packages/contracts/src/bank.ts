import { z } from "zod";
import { draftRevision } from "./drafts.js";

const label = z
  .string()
  .trim()
  .max(100)
  .refine((s) => !s.includes("\0"));
const difficulty = z.enum(["", "easy", "medium", "hard"]);
const type = z.enum(["choice", "boolean", "gap", "written", "file"]);
export const bankMetadata = z.strictObject({
  collection: label,
  topic: label,
  difficulty,
});
export const bankQuery = bankMetadata.partial().extend({
  type: type.optional(),
  q: label.optional(),
  after: z.uuid().optional(),
  archived: z.enum(["true", "false"]).default("false"),
});
export const bankRow = bankMetadata.extend({
  ...draftRevision.shape,
  id: z.uuid(),
  prompt: z.string(),
  type,
  archivedAt: z.iso.datetime().nullable(),
});
export const bankPage = z.strictObject({
  items: z.array(bankRow),
  next: z.uuid().nullable(),
  collections: z.array(z.string()),
  imports: z.boolean(),
  limits: z.strictObject({
    allowedTypes: z.array(z.string()),
    maxFiles: z.int(),
    maxBytesPerFile: z.int(),
  }),
});
export const bankSelection = z.union([
  z.strictObject({
    ids: z
      .array(z.uuid())
      .min(1)
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length),
  }),
  z.strictObject({
    collection: label.refine((s) => s.length > 0),
    count: z.int().min(1).max(50),
  }),
]);
export const importRequest = z.strictObject({
  csv: z.string().min(1).max(200000),
  confirm: z.boolean(),
});
export const importReport = z.strictObject({
  errors: z.array(z.strictObject({ row: z.int(), message: z.string() })),
  preview: z.array(z.strictObject({ prompt: z.string(), type })),
  created: z.int(),
});
