import { expect, test } from "vitest";
import {
  normalizeGap,
  publicationQuestions,
} from "../src/assessments/questions.js";

import { questionEdit } from "../src/assessments/questions.js";
test("empty drafts can be saved but not published", () => {
  expect(questionEdit.parse({ revision: 1, questions: [] })).toEqual({
    revision: 1,
    questions: [],
  });
  expect(questionEdit.safeParse({ revision: 0, questions: [] }).success).toBe(
    false,
  );
});
const limits = {
  allowedTypes: ["application/pdf"],
  maxFiles: 2,
  maxBytesPerFile: 1024,
};
const schema = publicationQuestions(limits);
const base = { prompt: "Question", required: true, marks: 1 };
const choice = {
  ...base,
  type: "choice",
  options: [
    { id: "a", label: "First" },
    { id: "b", label: "Second" },
  ],
  multiple: false,
  correctIds: ["a"],
};
const gap = {
  ...base,
  type: "gap",
  normalizeWhitespace: true,
  ignoreCase: true,
  alternatives: ["New York", "NYC"],
};
const file = { ...base, type: "file", ...limits };
const written = { ...base, type: "written" };
const boolean = { ...base, type: "boolean", correct: false };

test("accepts all five types and both choice modes", () => {
  const questions = [
    choice,
    { ...choice, multiple: true, correctIds: ["a", "b"] },
    gap,
    file,
    written,
    boolean,
  ];
  expect(schema.parse(questions)).toEqual(questions);
});

test("preserves exact alternatives unless normalization is enabled", () => {
  const raw = " New\tYORK ";
  expect(normalizeGap(raw, gap)).toBe("new york");
  const exact = { ...gap, normalizeWhitespace: false, ignoreCase: false };
  expect(normalizeGap(raw, exact)).toBe(raw);
  expect(schema.parse([{ ...exact, alternatives: [raw] }])[0]).toMatchObject({
    alternatives: [raw],
  });
});

test("rejects invalid publication data and incompatible keys", () => {
  expect(schema.safeParse([]).success).toBe(false);
  for (const question of [
    { ...written, prompt: " " },
    { ...written, marks: 0 },
    {
      ...written,
      image: { id: "https://example.org/image", alt: "External URL" },
    },
    {
      ...written,
      image: { id: "3c7ee296-26f5-4ab4-9183-d0d89bb5641c", alt: " " },
    },
    { ...written, prompt: "a\0b" },
    { ...written, prompt: "x".repeat(8001) },
    { ...written, correct: true },
    { ...boolean, correct: "false" },
    { ...choice, correctIds: [] },
    { ...choice, correctIds: ["a", "b"] },
    { ...choice, multiple: true, correctIds: ["a", "a"] },
    { ...choice, correctIds: ["unknown"] },
    { ...choice, options: [choice.options[0], choice.options[0]] },
    { ...gap, alternatives: [" "] },
    { ...gap, alternatives: ["New York", " new   YORK"] },
    { ...file, allowedTypes: ["text/html"] },
    { ...file, maxFiles: 3 },
    { ...file, maxBytesPerFile: 1025 },
    { ...file, correctIds: ["a"] },
  ]) {
    expect(schema.safeParse([question]).success).toBe(false);
  }
});
