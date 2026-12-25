import { bestScore } from "./results.js";
import { z } from "zod";
const feedback = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => !v.includes("\0"));
const mark = z.number().nonnegative().nullable();
const position = z.int().nonnegative();
export const gradeEdit = z.strictObject({
  revision: z.int().nonnegative(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((v) => !v.includes("\0")),
  feedback,
  question: z.strictObject({ position, awarded: mark }).nullable(),
});
export const gradeChange = z.strictObject({
  position,
  previous: mark,
  awarded: mark,
});
export const gradeReview = z.strictObject({
  best: bestScore.nullable(),
  answerReview: z.boolean(),
  released: z.boolean(),
  release: z.enum(["manual", "immediate", "scheduled"]),
  learner: z.string(),
  number: z.int().positive(),
  revision: z.int().nonnegative(),
  feedback,
  maximum: z.string(),
  total: z.string().nullable(),
  percentage: z.string().nullable(),
  passed: z.boolean().nullable(),
  items: z.array(
    z.strictObject({
      prompt: z.string(),
      type: z.enum(["choice", "gap", "boolean", "written", "file"]),
      response: z.array(z.string()),
      files: z.array(z.strictObject({ id: z.uuid(), name: z.string() })),
      maximum: z.number().positive(),
      awarded: mark,
      feedback,
    }),
  ),
  history: z.array(
    z.strictObject({
      revision: z.int(),
      actor: z.string(),
      reason: z.string(),
      createdAt: z.iso.datetime(),
      changes: z.array(gradeChange),
    }),
  ),
});
export const answerAccess = z.strictObject({ position, id: z.uuid() });
export const answerGrant = z.strictObject({ url: z.url() });
