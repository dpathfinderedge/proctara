"use client";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  platformSettings,
  workspaceDefaults,
  defaultsDecision,
} from "@proctara/contracts";
import type { z } from "zod";
import {
  History,
  SlidersHorizontal,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control, check } from "@/components/ui/styles";
import { AccessError, command } from "@/lib/identity";
import { time } from "../billing-list";

type Settings = z.infer<typeof platformSettings>;
type Defaults = z.infer<typeof workspaceDefaults>;
function values({
  defaultAttempts,
  defaultDurationMinutes,
  defaultShuffle,
}: Defaults) {
  return { defaultAttempts, defaultDurationMinutes, defaultShuffle };
}
const labels = {
  defaultDurationMinutes: "Duration",
  defaultAttempts: "Attempts",
  defaultShuffle: "Shuffle",
};
const fields = [
  "defaultDurationMinutes",
  "defaultAttempts",
  "defaultShuffle",
] as const;
function display(key: keyof Defaults, data: Defaults) {
  if (key === "defaultShuffle") return data.defaultShuffle ? "On" : "Off";
  return String(data[key]) + (key === "defaultDurationMinutes" ? " min" : "");
}

function Revisions({ current, previous }: Settings) {
  return (
    <Card>
      <h2 className="flex items-center gap-2 font-semibold">
        <History aria-hidden className="text-primary" size={18} />
        Recent revisions
      </h2>
      <ol className="mt-2 divide-y divide-border">
        {[current, ...previous].map((row) => (
          <li key={row.revision} className="grid gap-1.5 py-4 text-sm">
            <div className="flex items-center gap-2 font-medium">
              Revision {row.revision}
              {row.revision === current.revision && (
                <span className="rounded-md bg-accent px-2 py-1 text-xs text-primary">
                  Current
                </span>
              )}
            </div>
            <span className="text-xs text-muted-foreground">
              {time(row.createdAt)}
            </span>
            <span className="text-sm">
              {row.defaultDurationMinutes} min · {row.defaultAttempts}{" "}
              {row.defaultAttempts === 1 ? "attempt" : "attempts"} · Shuffle{" "}
              {row.defaultShuffle ? "on" : "off"}
            </span>
          </li>
        ))}
      </ol>
      <a
        href="/platform/audit?activity=settings"
        className="inline-flex min-h-10 items-center gap-2 text-sm font-medium text-primary hover:underline"
      >
        View settings audit log <ArrowRight aria-hidden size={15} />
      </a>
    </Card>
  );
}

export function DefaultsEditor({ initial }: { initial: Settings }) {
  const [data, setData] = useState(initial);
  const [review, setReview] = useState<Defaults | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const current = data.current;
  const {
    register,
    handleSubmit,
    reset,
    formState: { isDirty, errors },
  } = useForm<Defaults>({
    resolver: zodResolver(workspaceDefaults),
    defaultValues: values(current),
  });
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current) title.current?.focus();
    focused.current = true;
  }, [review]);

  async function save() {
    if (!review || busy) return;
    setBusy(true);
    try {
      const input = defaultsDecision.parse({
        revision: current.revision,
        defaults: review,
        confirm: true,
      });
      const response = platformSettings.parse(
        await command("platform/settings/revisions", "POST", input),
      );
      setData(response);
      reset(values(response.current));
      setSaved(true);
      setReview(null);
    } catch (error) {
      if (error instanceof AccessError) {
        window.location.reload();
        return;
      }
      setFailure(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
      <Card>
        <h2
          ref={title}
          tabIndex={-1}
          className="flex items-center gap-2 text-lg font-semibold tracking-tight"
        >
          <SlidersHorizontal aria-hidden size={18} className="text-primary" />
          {review ? "Review changes" : "New workspace defaults"}
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Existing workspaces, assignments and exams keep their current
          settings.
        </p>
        {review ? (
          <>
            <dl className="my-5 divide-y divide-border border-y border-border">
              {fields
                .filter((key) => current[key] !== review[key])
                .map((key) => (
                  <div
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-2 py-4 text-sm"
                  >
                    <dt>{labels[key]}</dt>
                    <dd className="flex items-center gap-2 tabular-nums">
                      <span className="text-muted-foreground">
                        {display(key, current)}
                      </span>
                      <ArrowRight size={16} aria-hidden />
                      <span className="sr-only">changes to</span>
                      <strong>{display(key, review)}</strong>
                    </dd>
                  </div>
                ))}
            </dl>
            <p className="text-sm">
              Confirming creates revision {current.revision + 1} for workspaces
              registered after this change.
            </p>
            {failure ? (
              <p role="alert" className="mt-4 text-sm text-destructive">
                Couldn’t confirm the change.{" "}
                <a className="underline" href="/platform/settings">
                  Reload the latest revision
                </a>{" "}
                before trying again.
              </p>
            ) : (
              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <Button disabled={busy} onClick={() => setReview(null)}>
                  Back to edit
                </Button>
                <Button variant="primary" disabled={busy} onClick={save}>
                  {busy ? "Saving…" : "Confirm defaults"}
                </Button>
              </div>
            )}
          </>
        ) : (
          <form
            noValidate
            onChange={() => setSaved(false)}
            onSubmit={handleSubmit((input) => {
              setSaved(false);
              setReview(input);
            })}
          >
            <div className="my-6 grid gap-5 sm:grid-cols-2">
              {(["defaultDurationMinutes", "defaultAttempts"] as const).map(
                (key) => {
                  const duration = key === "defaultDurationMinutes";
                  return (
                    <div key={key} className="grid content-start gap-2">
                      <label htmlFor={key} className="text-sm font-medium">
                        {duration ? "Exam duration (minutes)" : "Attempt limit"}
                      </label>
                      <input
                        className={control}
                        id={key}
                        type="number"
                        min={1}
                        max={duration ? 1440 : 20}
                        aria-describedby={key + "-help"}
                        aria-invalid={!!errors[key]}
                        {...register(key, { valueAsNumber: true })}
                      />
                      <span
                        id={key + "-help"}
                        className={
                          errors[key]
                            ? "text-xs text-destructive"
                            : "text-xs text-muted-foreground"
                        }
                      >
                        {duration
                          ? "1 to 1,440 whole minutes"
                          : "1 to 20 attempts per learner"}
                      </span>
                    </div>
                  );
                },
              )}
            </div>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-4">
              <input
                type="checkbox"
                className={check + " mt-0.5"}
                {...register("defaultShuffle")}
              />
              <span className="grid gap-1 text-sm">
                <span className="font-medium">
                  Shuffle questions and options
                </span>
                <span className="text-muted-foreground">
                  Start new assessment drafts with both shuffle settings
                  enabled.
                </span>
              </span>
            </label>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck size={16} aria-hidden />
                Changes are logged
              </span>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="ghost"
                  className="disabled:text-muted-foreground disabled:opacity-100"
                  disabled={!isDirty}
                  onClick={() => reset(values(current))}
                >
                  Discard
                </Button>
                <Button
                  variant="primary"
                  type="submit"
                  disabled={!isDirty}
                  className="disabled:bg-background disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none disabled:ring-1 disabled:ring-border"
                >
                  Review changes
                </Button>
              </div>
            </div>
            {saved && (
              <p
                role="status"
                className="mt-4 rounded-lg bg-accent p-3 text-sm text-primary"
              >
                Revision {current.revision} saved for new workspaces.
              </p>
            )}
          </form>
        )}
      </Card>
      <Revisions {...data} />
    </div>
  );
}
