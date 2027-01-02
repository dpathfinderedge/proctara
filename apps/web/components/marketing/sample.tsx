"use client";
import { useState } from "react";
import { ChartColumn, RotateCcw } from "lucide-react";
import { Choices } from "@/components/learner/choices";
import { Button } from "@/components/ui/button";

const teams = ["North", "East", "West"];
const scores = [68, 92, 75];
export function Sample() {
  const [answer, setAnswer] = useState<number[]>([]);
  const [checked, setChecked] = useState(false);
  const correct = answer[0] === 1;
  return (
    <div className="relative isolate rounded-[2rem] bg-accent p-3 sm:p-8 lg:p-7 xl:p-10">
      <svg
        aria-hidden
        className="absolute inset-0 -z-10 size-full rounded-[2rem] text-primary/25"
        width="100%"
        height="100%"
      >
        <defs>
          <pattern
            id="dot"
            width="16"
            height="16"
            patternUnits="userSpaceOnUse"
          >
            <circle cx="2" cy="2" r="1.1" fill="currentColor" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#dot)" />
      </svg>
      <section
        aria-label="Sample assessment"
        className="relative rounded-2xl border border-border bg-card shadow-[0_18px_48px_-20px_rgba(43,35,132,.36)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-4 sm:px-6">
          <span className="inline-flex items-center gap-2 font-semibold">
            <ChartColumn aria-hidden size={18} className="text-primary" />
            Data literacy
          </span>
          <span className="rounded-full bg-accent px-2.5 py-1 text-xs font-medium text-primary">
            Interactive sample
          </span>
        </div>
        <div className="p-4 sm:p-6">
          <fieldset className="min-w-0">
            <legend className="text-lg leading-snug font-semibold tracking-tight sm:text-xl">
              Which team completed more than 80% of its training?
            </legend>
            <div className="my-5 grid gap-3 rounded-xl bg-background p-4 text-xs font-medium">
              {teams.map((team, i) => (
                <div key={team} className="flex items-center gap-3">
                  <span className="w-10">{team}</span>
                  <span className="grow rounded-full bg-border">
                    <span
                      style={{ width: scores[i] + "%" }}
                      className="block h-3 rounded-full bg-primary"
                    />
                  </span>
                  <span className="tabular-nums">{scores[i]}%</span>
                </div>
              ))}
            </div>
            <div className="grid gap-2 min-[500px]:grid-cols-3 [&_label]:gap-2 [&_label]:px-3 [&_label]:py-3">
              <Choices
                options={teams}
                multiple={false}
                value={answer}
                onChange={(v) => {
                  setChecked(false);
                  setAnswer(v);
                }}
              />
            </div>
          </fieldset>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <span role="status" className="text-sm text-muted-foreground">
              {checked
                ? correct
                  ? "Correct. East reached 92%."
                  : "Try again. Look for a value above 80%."
                : "Try it here. No sign-in."}
            </span>
            {checked ? (
              <Button
                onClick={() => {
                  setChecked(false);
                  setAnswer([]);
                }}
              >
                <RotateCcw size={15} aria-hidden />
                Reset
              </Button>
            ) : (
              <Button
                variant="primary"
                disabled={!answer.length}
                onClick={() => setChecked(true)}
              >
                Check answer
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
