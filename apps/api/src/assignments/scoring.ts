import { z } from "zod";
import { Prisma } from "../generated/prisma/client.js";
import { draftSettings } from "@proctara/contracts";
import {
  fileLimits,
  normalizeGap,
  publicationQuestions,
} from "../assessments/questions.js";
import { answers, sequence } from "./attempt-data.js";

const questions = publicationQuestions(fileLimits);
// Cover the entire finite JS mark range without rounding small questions
// out of the total. Never change the global Decimal configuration.
const Points = Prisma.Decimal.clone({ precision: 700 });

function permutation(values: number[], size: number) {
  if (
    values.length !== size ||
    new Set(values).size !== size ||
    values.some((i) => i < 0 || i >= size)
  )
    throw Error("Invalid attempt order");
}

function award(
  q: z.infer<typeof questions>[number],
  options: number[],
  answer: unknown,
) {
  permutation(options, q.type === "choice" ? q.options.length : 0);
  if (answer === undefined) return 0;
  switch (q.type) {
    case "written":
      return z.string().parse(answer).trim() ? null : 0;
    case "file":
      return z.array(z.uuid()).max(q.maxFiles).parse(answer).length ? null : 0;
    case "gap": {
      const value = normalizeGap(z.string().max(1000).parse(answer), q);
      return q.alternatives.some((a) => normalizeGap(a, q) === value)
        ? q.marks
        : 0;
    }
    case "boolean": {
      const selected = z.array(z.int().min(0).max(1)).max(1).parse(answer);
      return selected[0] === (q.correct ? 0 : 1) ? q.marks : 0;
    }
    case "choice": {
      const selected = z
        .array(z.int().min(0).lt(options.length))
        .max(q.multiple ? options.length : 1)
        .parse(answer);
      const ids = new Set(
        selected.map((i) => {
          const index = options[i];
          const option = index === undefined ? undefined : q.options[index];
          if (!option) throw Error("Invalid attempt option");
          return option.id;
        }),
      );
      if (ids.size !== selected.length) throw Error("Repeated selection");
      return ids.size === q.correctIds.length &&
        q.correctIds.every((id) => ids.has(id))
        ? q.marks
        : 0;
    }
  }
}

export function scoreAttempt(
  version: { questions: unknown; settings: unknown },
  attempt: { sequence: unknown; answers: unknown },
) {
  const source = questions.parse(version.questions);
  const { passingPercent } = draftSettings.parse(version.settings);
  const layout = sequence.parse(attempt.sequence);
  permutation(
    layout.map((slot) => slot.index),
    source.length,
  );
  const saved = answers.parse(attempt.answers);
  if (
    Object.keys(saved).some(
      (key) =>
        !/^\d+$/.test(key) ||
        String(Number(key)) !== key ||
        Number(key) >= layout.length,
    )
  )
    throw Error("Unknown answer position");
  const items = layout.map(({ index, options }, position) => {
    const q = source[index];
    if (!q) throw Error("Unknown question");
    return {
      index,
      maximum: q.marks,
      awarded: award(q, options, saved[position]),
    };
  });
  return summarize(items, passingPercent);
}

export function summarize<
  T extends { maximum: number; awarded: number | null },
>(items: T[], passingPercent: number | null) {
  const maximum = items.reduce(
    (sum, item) => sum.plus(item.maximum),
    new Points(0),
  );
  const pending = items.some((item) => item.awarded === null);
  const total = items.reduce(
    (sum, item) => sum.plus(item.awarded ?? 0),
    new Points(0),
  );
  const scaled = total.times(100);
  return {
    items,
    maximum: maximum.toString(),
    total: pending ? null : total.toString(),
    percentage: pending
      ? null
      : scaled.div(maximum).toFixed(2, Points.ROUND_HALF_UP),
    passed:
      pending || passingPercent === null
        ? null
        : scaled.gte(maximum.times(passingPercent)),
  };
}
