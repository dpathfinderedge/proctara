import { z } from "zod";

// Private authoring responses only. The API validates scoring rules.
const common = {
  image: z.strictObject({ id: z.uuid(), alt: z.string() }).optional(),
  prompt: z.string(),
  marks: z.number(),
  required: z.boolean(),
};
const files = {
  allowedTypes: z.array(z.string()),
  maxFiles: z.number(),
  maxBytesPerFile: z.number(),
};
const question = z.discriminatedUnion("type", [
  z.strictObject({
    ...common,
    type: z.literal("choice"),
    multiple: z.boolean(),
    options: z.array(z.strictObject({ id: z.string(), label: z.string() })),
    correctIds: z.array(z.string()),
  }),
  z.strictObject({
    ...common,
    type: z.literal("boolean"),
    correct: z.boolean(),
  }),
  z.strictObject({
    ...common,
    type: z.literal("gap"),
    alternatives: z.array(z.string()),
    ignoreCase: z.boolean(),
    normalizeWhitespace: z.boolean(),
  }),
  z.strictObject({ ...common, type: z.literal("written") }),
  z.strictObject({ ...common, type: z.literal("file"), ...files }),
]);
export const sheet = z.strictObject({
  revision: z.int(),
  questions: z.array(question),
  limits: z.strictObject(files),
});
export type Sheet = z.infer<typeof sheet>;
export type Question = z.infer<typeof question>;
export const types = {
  choice: "Multiple choice",
  boolean: "True or false",
  gap: "Fill in the gap",
  written: "Written response",
  file: "File upload",
};
export const option = () => ({ id: crypto.randomUUID(), label: "" });
export function createQuestion(
  type: string,
  limits: Sheet["limits"],
): Question {
  const base = { prompt: "", marks: 1, required: true };
  switch (type) {
    case "boolean":
      return { ...base, type, correct: true };
    case "gap":
      return {
        ...base,
        type,
        alternatives: [""],
        ignoreCase: true,
        normalizeWhitespace: true,
      };
    case "written":
      return { ...base, type };
    case "file":
      return { ...base, type, ...limits, maxFiles: 1 };
    default:
      return {
        ...base,
        type: "choice",
        multiple: false,
        options: [option(), option()],
        correctIds: [],
      };
  }
}

export function problem(q: Question) {
  if (q.image && !q.image.alt.trim()) return "Describe the attached image.";
  if (!q.prompt.trim()) return "Enter a prompt.";
  if (!(q.marks > 0)) return "Enter positive marks.";
  if (q.type === "choice") {
    if (q.options.some((o) => !o.label.trim())) return "Complete each option.";
    if (!q.correctIds.length) return "Mark the correct answer.";
  }
  if (q.type === "gap") {
    if (q.alternatives.some((a) => !a.trim() || a.length > 1000))
      return "Enter one answer per line, up to 1,000 characters each.";
    if (q.alternatives.length > 100) return "Use up to 100 answers.";
    const normalized = q.alternatives
      .map((a) => (q.normalizeWhitespace ? a.trim().replace(/\s+/gu, " ") : a))
      .map((a) => (q.ignoreCase ? a.toLowerCase() : a));
    if (new Set(normalized).size !== normalized.length)
      return "Remove duplicate accepted answers.";
  }
  if (q.type === "file" && !q.allowedTypes.length) return "Select a file type.";
}
