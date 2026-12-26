import { z } from "zod";
import { assignmentAnalytics } from "./assignments.js";

export const reportGroup = z.enum([
  "assessment",
  "cohort",
  "instructor",
  "learner",
  "month",
  "question",
]);
const date = z.iso.date().refine((value) => !value.startsWith("0000"));
export const reportQuery = z
  .strictObject({
    group: reportGroup.default("assessment"),
    from: date.optional(),
    to: date.optional(),
    versionId: z.uuid().optional(),
    cohortId: z.uuid().optional(),
    q: z
      .string()
      .trim()
      .max(100)
      .refine((s) => !s.includes("\0"))
      .optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: "Start date must not be after end date.",
    path: ["to"],
  })
  .refine((q) => q.group !== "question" || !!q.versionId, {
    message: "Select an assessment version to compare questions.",
    path: ["versionId"],
  });
const count = z.int().nonnegative();
export const performanceMetrics = assignmentAnalytics.extend({
  attempts: count,
  flagged: count.nullable(),
});
export const comparison = performanceMetrics.extend({
  id: z.string(),
  label: z.string(),
});
export const questionOutcome = z.strictObject({
  number: z.int().positive(),
  type: z.enum(["choice", "boolean", "gap", "written", "file"]),
  prompt: z.string().max(8000).nullable(),
  answered: count,
  omitted: count,
  full: count,
  partial: count,
  zero: count,
  average: z.number().min(0).max(100).nullable(),
});
export const performanceReport = z.strictObject({
  timezone: z.string(),
  cohorts: z.boolean(),
  summary: performanceMetrics,
  rows: z.array(comparison).max(15),
  questions: z.array(questionOutcome).max(15).optional(),
  more: z.boolean(),
});
