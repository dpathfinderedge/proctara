import { Check, ChevronDown, Flag, LayoutGrid } from "lucide-react";
import type { z } from "zod";
import type { examState } from "@proctara/contracts";
import { cn } from "@/lib/utils";

type Props = {
  state: z.infer<typeof examState>;
  forward: boolean;
  blocked: boolean;
  reviewing: boolean;
  jump: (index: number) => void;
};

export function QuestionNavigator({
  state,
  forward,
  blocked,
  reviewing,
  jump,
}: Props) {
  const { position, total } = state;
  const answered = new Set(state.answered);
  const flags = new Set(state.flagged);
  const missing = new Set(state.missingRequired);
  return (
    <details
      open={reviewing}
      className="group min-w-0 rounded-xl border border-border bg-card"
    >
      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-2 rounded-xl px-4 py-3 text-sm focus-visible:outline-primary">
        <LayoutGrid size={16} className="text-primary" aria-hidden />
        <span className="mr-auto font-semibold">Questions</span>
        {!forward && (
          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Flag size={14} aria-hidden />
            {flags.size} flagged
          </span>
        )}
        <ChevronDown size={16} className="group-open:rotate-180" aria-hidden />
      </summary>
      <div className="grid gap-4 border-t border-border p-4">
        <p className="text-sm text-muted-foreground">
          {forward
            ? "Forward only. Use Next question to advance. You cannot return to earlier questions."
            : "Select a question to review or change your answer."}
        </p>
        <div className="grid max-h-52 grid-cols-[repeat(auto-fill,minmax(3rem,1fr))] gap-2 overflow-y-auto p-1">
          {Array.from({ length: total }, (_, i) => {
            const current = i === position;
            const marked = flags.has(i);
            const done = answered.has(i);
            const label = [
              "Question " + (i + 1),
              done
                ? "answered"
                : missing.has(i)
                  ? "required and unanswered"
                  : "unanswered",
              marked ? "flagged" : "",
            ]
              .filter(Boolean)
              .join(", ");
            return (
              <button
                key={i}
                type="button"
                aria-label={label}
                aria-current={current ? "step" : undefined}
                disabled={forward || blocked || (current && !reviewing)}
                onClick={() => jump(i)}
                className={cn(
                  "relative flex min-h-12 items-center justify-center rounded-lg border border-border text-sm font-semibold tabular-nums enabled:cursor-pointer enabled:hover:border-primary focus-visible:outline-primary",
                  done && "bg-primary/5 text-primary",
                  current &&
                    "border-primary bg-primary text-primary-foreground",
                )}
              >
                {i + 1}
                {done && (
                  <Check
                    aria-hidden
                    size={12}
                    className="absolute bottom-0.5 left-0.5"
                  />
                )}
                {marked && (
                  <Flag
                    aria-hidden
                    size={12}
                    className="absolute top-0.5 right-0.5 fill-current"
                  />
                )}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1">
            <Check size={14} aria-hidden />
            {answered.size} answered
          </span>
          <span>{total - answered.size} unanswered</span>
          {!forward && <span>{missing.size} required left</span>}
        </div>
      </div>
    </details>
  );
}
