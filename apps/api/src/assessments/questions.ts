import { z } from "zod";

// Answer keys stay in the API. Text here is the visible text from sanitized content.
const text = z.string().trim().min(1);
const distinct = (values: string[]) => new Set(values).size === values.length;
const base = {
  prompt: text,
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

export function publicationQuestions(limits: {
  allowedTypes: readonly string[];
  maxBytesPerFile: number;
  maxFiles: number;
}) {
  const choice = z
    .strictObject({
      ...base,
      type: z.literal("choice"),
      multiple: z.boolean(),
      options: z.array(z.strictObject({ id: text, label: text })).min(2),
      correctIds: z.array(text).min(1).refine(distinct, "Duplicate answer"),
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
      alternatives: z.array(z.string().refine((s) => !!s.trim())).min(1),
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
    .min(1)
    .refine(
      (questions) =>
        Number.isFinite(questions.reduce((n, q) => n + q.marks, 0)),
      "Invalid total marks",
    );
}
