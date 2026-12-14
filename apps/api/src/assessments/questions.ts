import { z } from "zod";

import { draftRevision } from "@proctara/contracts";
// Instructor-only schemas. Prompts are text with a small set of formatting markers.
const text = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine((s) => !s.includes("\0"));
const distinct = (values: string[]) => new Set(values).size === values.length;
const base = {
  image: z.strictObject({ id: z.uuid(), alt: text }).optional(),
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(8000)
    .refine((s) => !s.includes("\0")),
  marks: z.number().positive(),
  required: z.boolean(),
};

export function normalizeGap(
  answer: string,
  settings: { ignoreCase: boolean; normalizeWhitespace: boolean },
) {
  const value = settings.normalizeWhitespace
    ? answer.trim().replace(/\s+/gu, " ")
    : answer;
  return settings.ignoreCase ? value.toLowerCase() : value;
}

export function publicationQuestions(
  limits: {
    allowedTypes: readonly string[];
    maxBytesPerFile: number;
    maxFiles: number;
  },
  minimum = 1,
) {
  const choice = z
    .strictObject({
      ...base,
      type: z.literal("choice"),
      multiple: z.boolean(),
      options: z
        .array(z.strictObject({ id: text, label: text }))
        .min(2)
        .max(50),
      correctIds: z
        .array(text)
        .min(1)
        .max(50)
        .refine(distinct, "Duplicate answer"),
    })
    .refine((q) => distinct(q.options.map((o) => o.id)), {
      path: ["options"],
      message: "Option IDs must be unique",
    })
    .refine((q) => q.multiple || q.correctIds.length === 1, {
      path: ["correctIds"],
      message: "Select one correct option",
    })
    .refine(
      (q) => {
        const ids = new Set(q.options.map((o) => o.id));
        return q.correctIds.every((id) => ids.has(id));
      },
      { path: ["correctIds"], message: "Unknown option" },
    );
  const gap = z
    .strictObject({
      ...base,
      type: z.literal("gap"),
      ignoreCase: z.boolean(),
      normalizeWhitespace: z.boolean(),
      alternatives: z
        .array(
          z
            .string()
            .max(1000)
            .refine((s) => !!s.trim() && !s.includes("\0")),
        )
        .min(1)
        .max(100),
    })
    .refine((q) => distinct(q.alternatives.map((s) => normalizeGap(s, q))), {
      path: ["alternatives"],
      message: "Repeated accepted answer after normalization",
    });
  const file = z.strictObject({
    ...base,
    type: z.literal("file"),
    allowedTypes: z
      .array(text.refine((type) => limits.allowedTypes.includes(type)))
      .min(1)
      .refine(distinct),
    maxBytesPerFile: z.int().positive().max(limits.maxBytesPerFile),
    maxFiles: z.int().positive().max(limits.maxFiles),
  });
  return z
    .array(
      z.discriminatedUnion("type", [
        choice,
        gap,
        file,
        z.strictObject({ ...base, type: z.literal("written") }),
        z.strictObject({
          ...base,
          type: z.literal("boolean"),
          correct: z.boolean(),
        }),
      ]),
    )
    .min(minimum)
    .refine(
      (questions) =>
        Number.isFinite(questions.reduce((n, q) => n + q.marks, 0)),
      "Invalid total marks",
    );
}

// Conservative development ceilings for authoring only. Uploads require separate enforcement.
export const fileLimits = {
  allowedTypes: ["application/pdf", "image/png", "image/jpeg"],
  maxFiles: 3,
  maxBytesPerFile: 5 * 1024 * 1024,
};
export const questionEdit = draftRevision.extend({
  questions: publicationQuestions(fileLimits, 0),
});
export const questionSheet = questionEdit.extend({
  limits: z.strictObject({
    allowedTypes: z.array(z.string()),
    maxFiles: z.int(),
    maxBytesPerFile: z.int(),
  }),
});
