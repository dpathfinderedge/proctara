import { reminderLabel } from "./reminders";
import type { z } from "zod";
import type { ReactNode } from "react";
import type { assignmentRow, learnerRow } from "@proctara/contracts";
import { Button } from "@/components/ui/button";
import { toolsRow } from "@/components/ui/styles";
export type Row = z.infer<typeof assignmentRow>;
export function local(value: string) {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function date(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
export function Summary({
  row,
}: {
  row: Omit<
    Row,
    "status" | "extendedUntil" | "revision" | "canEditSchedule"
  > & {
    extendedUntil?: string | null;
  };
}) {
  return (
    <div className="grid min-w-0 gap-4">
      <div>
        <span className="text-xs font-semibold text-primary">
          Version {row.number} · {row.durationMinutes} min
        </span>
        <h2 className="mt-1 wrap-anywhere">{row.title}</h2>
      </div>
      <dl className="grid grid-cols-1 gap-4 rounded-xl border border-border bg-muted/40 p-4 text-sm sm:grid-cols-2 [&_dt]:mb-1 [&_dt]:text-xs [&_dt]:text-muted-foreground [&_dd]:font-medium">
        <div>
          <dt>Starts</dt>
          <dd>{date(row.startsAt)}</dd>
        </div>
        <div>
          <dt>Deadline</dt>
          <dd>{date(row.endsAt)}</dd>
          {row.extendedUntil && (
            <dd className="mt-1 text-xs text-primary">
              Latest extension · {date(row.extendedUntil)}
            </dd>
          )}
        </div>
        <div>
          <dt>Exam rules</dt>
          <dd>
            {row.attemptLimit} {row.attemptLimit === 1 ? "attempt" : "attempts"}{" "}
            · {row.navigation === "free" ? "Free navigation" : "Forward only"} ·
            {row.security === "webcam"
              ? "Webcam readiness · " + row.browserControls.join(", ")
              : row.security === "browser"
                ? "Browser proctoring · " + row.browserControls.join(", ")
                : "Standard security"}
          </dd>
        </div>
        <div>
          <dt>Result release</dt>
          <dd className="capitalize">
            {row.releaseAt ? date(row.releaseAt) : row.release}
          </dd>
        </div>
        <div className="col-span-full">
          <dt>Learner reminders</dt>
          <dd>
            {reminderLabel(row.reminderMinutes)}
            {row.reminderMinutes > 0 ? " opening and each deadline" : ""}
          </dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}
      </p>
      {row.instructions && (
        <p className="whitespace-pre-wrap wrap-anywhere">{row.instructions}</p>
      )}
    </div>
  );
}
export function Roster<T extends z.infer<typeof learnerRow>>({
  renderTiming,
  count,
  items,
  next,
  after,
  page,
  busy,
}: {
  count: number;
  after?: string | null;
  busy: boolean;
  page: (cursor: string | null) => void;
  items: T[];
  next: string | null;
  renderTiming?: (item: T) => ReactNode;
}) {
  return (
    <div className="grid gap-3">
      <h3>
        {count} {count === 1 ? "recipient" : "recipients"}
      </h3>
      <ul className="divide-y divide-border">
        {items.map((row) => (
          <li
            key={row.id}
            className="flex flex-wrap justify-between gap-x-4 py-2 text-sm wrap-anywhere"
          >
            <strong className="font-medium">{row.name}</strong>
            <span className="text-muted-foreground">{row.email}</span>
            {renderTiming?.(row)}
          </li>
        ))}
      </ul>
      <div className={toolsRow}>
        {after && (
          <Button disabled={busy} variant="ghost" onClick={() => page(null)}>
            First recipients
          </Button>
        )}
        {next && (
          <Button
            disabled={busy}
            variant="secondary"
            onClick={() => page(next)}
          >
            Next recipients
          </Button>
        )}
      </div>
    </div>
  );
}
