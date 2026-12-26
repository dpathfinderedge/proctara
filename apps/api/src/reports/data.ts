import type { z } from "zod";
import type { performanceMetrics } from "@proctara/contracts";
import type { Actor, Tx } from "../identity/tenancy.js";
import { listAudit } from "../identity/organization.js";
import { performance } from "../assignments/performance.js";
import type { Input } from "./service.js";

export type Report = {
  title: string;
  context: string[];
  columns: string[];
  rows: (number | string)[][];
  monitor: boolean;
};
export class ReportLimit extends Error {}

type Metrics = z.infer<typeof performanceMetrics>;
const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
function rate(part: number, total: number) {
  return total ? percent.format(part / total) : "—";
}
const bands = ["0–<20%", "20–<40%", "40–<60%", "60–<80%", "80–100%"];

function metrics(d: Metrics) {
  return {
    Eligible: d.eligible,
    Started: d.started,
    Participation: rate(d.started, d.eligible),
    Completed: d.completed,
    Completion: rate(d.completed, d.eligible),
    Attempts: d.attempts,
    "Pending grading": d.pending,
    Graded: d.graded,
    "With threshold": d.assessed,
    Passed: d.passed,
    "Pass rate": rate(d.passed, d.assessed),
    "Average score": d.average === null ? "—" : d.average + "%",
    ...Object.fromEntries(bands.map((name, i) => [name, d.bands[i] ?? 0])),
    ...(d.flagged === null ? {} : { "Flagged attempts": d.flagged }),
  };
}

async function collect(tx: Tx, actor: Actor, input: Input): Promise<Report> {
  const limit = input.format === "pdf" ? 500 : 5000;
  const { from, to, q } = input.filters;
  const context = [
    "Generated " + new Date().toISOString(),
    ...(from ? ["From " + from] : []),
    ...(to ? ["Through " + to] : []),
  ];
  if (input.source === "audit") {
    const { action } = input.filters;
    if (action) context.push("Action · " + action);
    if (q) context.push("Search · " + q);
    const { items, next } = await listAudit(tx, actor, input.filters, limit);
    if (next) throw new ReportLimit();
    return {
      title: "Organization audit log",
      context,
      columns: [
        "Recorded (UTC)",
        "Actor",
        "Action",
        "Record",
        "Outcome",
        "Event ID",
      ],
      rows: items.map((r) => [
        r.createdAt.toISOString(),
        r.actor,
        r.action,
        r.targetId,
        r.outcome,
        r.id,
      ]),
      monitor: false,
    };
  }

  const { group, versionId, cohortId } = input.filters;
  const { summary, timezone, rows, questions, more } = await performance(
    tx,
    actor,
    input.filters,
    limit,
  );
  if (more) throw new ReportLimit();
  const title = "Results by " + group;
  const monitor = summary.flagged !== null;
  const totals = metrics(summary);
  context.push("Assignment starts · " + timezone);
  if (versionId) context.push("Assessment version · " + versionId);
  if (cohortId) context.push("Current cohort · " + cohortId);
  if (q)
    context.push(
      "Row search · " + q + " (totals include all matching assignments)",
    );
  context.push(
    "Each eligible recipient counts once per assignment. Completion requires at least one submission.",
    "Scores use the highest finalized grade, including unreleased grades. Ties use the earliest attempt. Pass rate requires a threshold.",
  );
  if (group === "cohort")
    context.push("Current cohort membership can overlap.");
  if (monitor)
    context.push(
      "Flagged attempts require review. A flag does not establish misconduct.",
    );
  context.push(
    "Overall · " +
      Object.entries(totals)
        .map(([k, v]) => k + " " + v)
        .join("   ·   "),
  );
  if (questions) {
    const prompts = questions.some((row) => row.prompt !== null);
    return {
      title,
      context,
      monitor,
      columns: [
        "Question",
        "Type",
        ...(prompts ? ["Prompt"] : []),
        "Answered",
        "Omitted",
        "Full",
        "Partial",
        "Zero",
        "Average score",
      ],
      rows: questions.map((r) => [
        r.number,
        r.type,
        ...(prompts ? [r.prompt ?? ""] : []),
        r.answered,
        r.omitted,
        r.full,
        r.partial,
        r.zero,
        r.average === null ? "—" : r.average + "%",
      ]),
    };
  }
  return {
    title,
    context,
    monitor,
    columns: [
      group.charAt(0).toUpperCase() + group.slice(1),
      ...Object.keys(totals),
      "Reference",
    ],
    rows: rows.map((r) => [r.label, ...Object.values(metrics(r)), r.id]),
  };
}

export async function snapshot(tx: Tx, actor: Actor, input: Input) {
  const report = await collect(tx, actor, input);
  if (Buffer.byteLength(JSON.stringify(report)) > 2 * 1024 * 1024)
    throw new ReportLimit();
  return report;
}
