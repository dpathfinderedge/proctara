import { scoreAttempt } from "../src/assignments/scoring.js";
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

import { readFileSync } from "node:fs";
import { bankInput } from "../src/assessments/bank.js";
import { parseBankCsv } from "../src/assessments/bank-csv.js";
test("bank CSV validates the downloadable template and gives actionable row numbers", () => {
  const csv = readFileSync(
    new URL("../../web/public/question-bank.csv", import.meta.url),
    "utf8",
  );
  const valid = parseBankCsv(
    csv.replace("Exits must be clear.", '"Exit, ""clear""?"'),
    bankInput,
  );
  expect(valid.errors).toEqual([]);
  expect(valid.rows.map((row) => row.question.type)).toEqual([
    "choice",
    "boolean",
    "gap",
    "written",
    "file",
  ]);
  expect(valid.rows[1]?.question.prompt).toBe('Exit, "clear"?');
  const invalid = parseBankCsv(
    csv
      .replace("Timetable,1", "Timetable,9")
      .replace(",,true,,,,,,", ",,maybe,,,,,,"),
    bankInput,
  );
  expect(invalid.errors.map((e) => e.row)).toEqual([2, 3]);
  expect(parseBankCsv("invalid", bankInput).errors[0]?.row).toBe(1);
  expect(
    bankInput.safeParse({
      ...valid.rows[0],
      question: {
        ...valid.rows[0]?.question,
        image: { id: "ad88fbde-2177-4fd8-940b-a8fac8fed917", alt: "Private" },
      },
    }).success,
  ).toBe(false);
});

const settings = {
  title: "Test",
  instructions: "",
  durationMinutes: 10,
  shuffleQuestions: true,
  shuffleOptions: true,
  passingPercent: 65,
};
test("scores the exact displayed set against shuffled option and question indices", () => {
  const multi = {
    ...choice,
    multiple: true,
    options: [...choice.options, { id: "c", label: "Third" }],
    correctIds: ["a", "c"],
  };
  const version = { questions: [multi, boolean, gap, choice], settings };
  const sequence = [
    { index: 2, options: [] },
    { index: 0, options: [1, 2, 0] },
    { index: 3, options: [1, 0] },
    { index: 1, options: [] },
  ];
  const score = (selected: number[]) =>
    scoreAttempt(version, {
      sequence,
      answers: { 0: " new    YORK ", 1: selected, 2: [1], 3: [1] },
    });
  expect(score([2, 1])).toMatchObject({
    total: "4",
    percentage: "100.00",
    passed: true,
  });
  for (const selected of [[1], [0, 1], [0, 1, 2], []])
    expect(score(selected).total).toBe("3");
  expect(() => score([2, 2])).toThrow();
  expect(() =>
    scoreAttempt(version, { sequence: sequence.slice(1), answers: {} }),
  ).toThrow();
  expect(() =>
    scoreAttempt(version, { sequence, answers: { 4: [0] } }),
  ).toThrow();
});
test("rounds display only, scores blanks as zero and defers submitted manual work", () => {
  const version = {
    questions: [
      { ...boolean, marks: 0.64999 },
      { ...written, marks: 0.25001 },
      { ...file, marks: 0.1 },
    ],
    settings,
  };
  const sequence = version.questions.map((_, index) => ({
    index,
    options: [],
  }));
  const score = (answer: string) =>
    scoreAttempt(version, { sequence, answers: { 0: [1], 1: answer } });
  expect(score("  ")).toMatchObject({
    maximum: "1",
    total: "0.64999",
    percentage: "65.00",
    passed: false,
  });
  expect(score("Response")).toMatchObject({
    total: null,
    percentage: null,
    passed: null,
  });
  expect(scoreAttempt(version, { sequence, answers: {} })).toMatchObject({
    total: "0",
    passed: false,
  });
});
test("preserves exact gap settings and distinguishes no pass threshold", () => {
  const version = {
    questions: [{ ...gap, ignoreCase: false, normalizeWhitespace: false }],
    settings: { ...settings, passingPercent: null },
  };
  const score = (value: string) =>
    scoreAttempt(version, {
      sequence: [{ index: 0, options: [] }],
      answers: { 0: value },
    });
  expect(score("NYC")).toMatchObject({ total: "1", passed: null });
  expect(score("nyc").total).toBe("0");
  expect(score(" NYC ").total).toBe("0");
});
