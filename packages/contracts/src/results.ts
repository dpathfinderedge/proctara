import { z } from "zod";
export const publishInput = z.strictObject({ revision: z.int().nonnegative() });
export const published = z.strictObject({ released: z.literal(true) });
export const resultQuery = z.strictObject({
  after: z.uuid().optional(),
  assignmentId: z.uuid().optional(),
});
export const bestScore = z.strictObject({
  number: z.int().positive(),
  total: z.string(),
  maximum: z.string(),
});
export const resultPage = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      assignmentId: z.uuid(),
      title: z.string(),
      number: z.int().positive(),
      finishedAt: z.iso.datetime(),
      status: z.enum(["pending", "awaiting", "released"]),
      best: bestScore.nullable(),
    }),
  ),
  next: z.uuid().nullable(),
});
export const publishedGrade = z.object({
  total: z.string(),
  maximum: z.string(),
  percentage: z.string(),
  passed: z.boolean().nullable(),
  feedback: z.string().default(""),
  items: z.array(
    z.object({
      awarded: z.number(),
      maximum: z.number(),
      feedback: z.string().default(""),
    }),
  ),
});
export const reviewAccess = z.strictObject({ enabled: z.boolean() });
export const resultDetail = z.strictObject({
  review: z
    .array(
      z.strictObject({ prompt: z.string(), response: z.array(z.string()) }),
    )
    .nullable(),
  id: z.uuid(),
  number: z.int(),
  title: z.string(),
  releasedAt: z.iso.datetime(),
  score: publishedGrade,
});
