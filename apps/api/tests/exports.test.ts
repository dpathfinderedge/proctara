import { expect, test } from "vitest";
import { exportRequest } from "@proctara/contracts";
import { randomUUID } from "node:crypto";
import { render } from "../src/reports/formats.js";
const report = {
  title: "Results by learner",
  monitor: false,
  context: ["Overall · 42"],
  columns: ["Learner", "Graded"],
  rows: [
    ["   =1+1", 42],
    ["@example", 2],
    ["\tformula", 0],
    ["\u200b＋1", 3],
    ['A "quote",\nÈkó', 1],
  ],
};

test("CSV preserves quoted fields and neutralizes hidden formula prefixes", async () => {
  const { body } = await render(report, "csv");
  const text = body.toString();
  expect(text).toMatch(/^\ufeff/);
  for (const prefix of ["   =1+1", "@example", "\tformula", "\u200b＋1"])
    expect(text).toContain("\"'" + prefix + '"');
  expect(text).toContain('"A ""quote"",\nÈkó","1"\r\n');
});

test("render native Excel and PDF downloads with representative data", async () => {
  const excel = await render(report, "xlsx");
  expect(excel.body.subarray(0, 4)).toEqual(Buffer.from([80, 75, 3, 4]));
  expect(excel.contentType).toContain("spreadsheetml");
  const pdf = await render(report, "pdf");
  expect(pdf.body.toString("ascii", 0, 5)).toBe("%PDF-");
  expect(pdf.body.toString("ascii").trimEnd().endsWith("%%EOF")).toBe(true);
});

test("exports reject partial pages, invalid filters and foreign scope claims", () => {
  const requestKey = randomUUID();
  for (const input of [
    { source: "audit", format: "csv", filters: { after: randomUUID() } },
    { source: "performance", format: "csv", filters: { page: 2 } },
    { source: "performance", format: "xlsx", filters: { group: "question" } },
    { source: "audit", format: "pdf", filters: { q: "\0" } },
    {
      source: "performance",
      format: "pdf",
      filters: { organizationId: randomUUID() },
    },
    { source: "performance", format: "xls", filters: {} },
  ])
    expect(exportRequest.safeParse({ requestKey, input }).success).toBe(false);
});
