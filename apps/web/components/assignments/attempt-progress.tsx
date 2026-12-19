import type { z } from "zod";
import type { attemptSnapshot } from "@proctara/contracts";
import { date } from "./shared";

const states = {
  inProgress: "In progress",
  finalizing: "Time up · Finalizing",
  manual: "Submitted",
  expired: "Time expired",
  closed: "Closed by instructor",
};

export function AttemptProgress({
  attempt,
  observedAt,
}: {
  attempt: z.infer<typeof attemptSnapshot> | null;
  observedAt: string;
}) {
  if (!attempt)
    return <p className="my-2 w-full text-muted-foreground">Not started</p>;
  const { answered, total, state, deadline, finishedAt } = attempt;
  const minutes = Math.ceil(
    (Date.parse(deadline) - Date.parse(observedAt)) / 60000,
  );
  return (
    <div className="my-2 grid w-full min-w-0 gap-2 rounded-xl border border-border bg-muted/30 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="font-semibold">
          Attempt {attempt.number} · {states[state]}
        </strong>
        <span className="tabular-nums">
          {answered} of {total} answered
        </span>
      </div>
      <progress
        aria-label="Questions answered"
        value={answered}
        max={total}
        className="h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
      />
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs leading-5 text-muted-foreground">
        <span>Started {date(attempt.startedAt)}</span>
        <span>
          {finishedAt
            ? "Finished " + date(finishedAt)
            : "Due " + date(deadline)}
          {state === "inProgress" && " · " + minutes + " min left"}
        </span>
      </div>
    </div>
  );
}
