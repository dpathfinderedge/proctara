"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  enterpriseDecision,
  enterpriseLimitDecision,
  enterpriseReview,
  type platformSubscriptions,
} from "@proctara/contracts";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { control, check } from "@/components/ui/styles";
import { names, features } from "@/components/billing/plans";
import { command, AccessError } from "@/lib/identity";
import { resources, comparisonColumns } from "../../usage";

type Review = z.infer<typeof enterpriseReview>;
type Usage = z.infer<typeof platformSubscriptions>["usage"];
const quotas = enterpriseLimitDecision.shape.limits;
type Limits = z.infer<typeof quotas>;
const decimal = z
  .string()
  .trim()
  .regex(/^(Unlimited|0|[1-9]\d{0,18})$/);
const count = decimal.transform((value) =>
  value === "Unlimited" ? null : Number(value),
);
const form = z
  .object({
    members: count,
    concurrentAttempts: count,
    assessments: count,
    questions: count,
    cohorts: count,
    storage: decimal.transform((value) =>
      value === "Unlimited" ? null : value,
    ),
  })
  .pipe(quotas);

function edit(value: number | string | null) {
  return value === null ? "Unlimited" : String(value);
}
function display(value: number | string | null) {
  return value === null ? "No limit" : BigInt(value).toLocaleString("en");
}
function LimitsEditor({
  initial,
  onReview,
  close,
}: {
  initial: Limits;
  onReview: (limits: Limits) => void;
  close: () => void;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.input<typeof form>, unknown, Limits>({
    resolver: zodResolver(form),
    defaultValues: {
      members: edit(initial.members),
      concurrentAttempts: edit(initial.concurrentAttempts),
      assessments: edit(initial.assessments),
      questions: edit(initial.questions),
      cohorts: edit(initial.cohorts),
      storage: edit(initial.storage),
    },
  });
  return (
    <form noValidate onSubmit={handleSubmit(onReview)} className="grid gap-5">
      <p id="quota-help" className="text-muted-foreground">
        Enter whole numbers or type Unlimited to remove a limit. Members must be
        at least 1. Other limits can be zero.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {resources.map(([key, label]) => (
          <label
            key={key}
            className="grid min-w-0 content-start gap-1.5 font-medium"
          >
            {label}
            <input
              className={control}
              {...register(key)}
              autoComplete="off"
              aria-invalid={!!errors[key]}
              aria-describedby={errors[key] ? key + "-error" : "quota-help"}
            />
            {errors[key] && (
              <span
                id={key + "-error"}
                role="alert"
                className="text-xs text-destructive"
              >
                {key === "storage"
                  ? "Enter 0–9223372036854775807 or Unlimited."
                  : key === "members"
                    ? "Enter 1–2147483647 or Unlimited."
                    : "Enter 0–2147483647 or Unlimited."}
              </span>
            )}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" type="submit">
          Review limits
        </Button>
      </div>
    </form>
  );
}

type Change = { kind: "standard" } | { kind: "custom"; limits: Limits };
function Impact({
  review,
  target,
  usage,
}: {
  review: Review;
  target: Review["current"];
  usage: Usage;
}) {
  const current = review.current;
  const removed = features
    .filter(([, has]) => has(current) && !has(target))
    .map(([label]) => label);
  const included = features
    .filter(([, has]) => has(target))
    .map(([label]) => label);
  return (
    <>
      <p className="font-semibold">
        {current.tier === target.tier
          ? "Update private limits"
          : names[current.tier] + " → " + names[target.tier]}
      </p>
      <div className="overflow-hidden rounded-xl border border-border">
        <div
          className="grid grid-cols-[1.4fr_1fr_1fr] gap-2 bg-background px-3 py-2 text-right text-xs font-medium text-muted-foreground"
          aria-hidden
        >
          <span className="text-left">Resource</span>
          <span>Current</span>
          <span>New limit</span>
        </div>
        <dl className="divide-y divide-border">
          {resources.map(([key, label]) => {
            const old = current.limits?.[key];
            const next = target.limits?.[key];
            const exceeds = next != null && BigInt(usage[key]) > BigInt(next);
            return (
              <div
                key={key}
                className={
                  "grid gap-2 px-3 py-2 text-right wrap-anywhere tabular-nums " +
                  comparisonColumns(key)
                }
              >
                <dt className="text-left">{label}</dt>
                <dd className="text-muted-foreground">
                  <span className="sr-only">Current </span>
                  <span>
                    {old === undefined ? "Unavailable" : display(old)}
                  </span>
                </dd>
                <dd
                  className={old !== next ? "font-semibold text-primary" : ""}
                >
                  <span className="sr-only">New limit </span>
                  <span>
                    {next === undefined ? "Unavailable" : display(next)}
                  </span>
                </dd>
                {exceeds && (
                  <dd className="col-span-full text-left text-xs font-medium text-destructive">
                    Current usage of {display(usage[key])} exceeds this limit.
                  </dd>
                )}
              </div>
            );
          })}
        </dl>
      </div>
      <div className="space-y-2 leading-5">
        <p>
          <strong>Included</strong> ·{" "}
          {included.join(", ") || "Core assessment tools"}
        </p>
        {removed.length > 0 && (
          <p className="font-medium text-destructive">
            Features removed · {removed.join(", ")}
          </p>
        )}
        <p className="text-muted-foreground">
          Changes take effect immediately. Existing records and exams in
          progress are preserved. Lower limits can restrict new work. This
          action does not charge the workspace or change its access status.
        </p>
      </div>
    </>
  );
}

type Data = z.infer<typeof platformSubscriptions>;
export function EnterpriseControls({
  review,
  current,
  usage,
  latest,
}: Pick<Data, "review" | "current" | "usage"> & { latest: string | null }) {
  const [status, setStatus] = useState("");
  const [pending, refresh] = useTransition();
  const router = useRouter();
  function saved(result: Review) {
    if (latest) {
      window.location.replace(latest);
      return;
    }
    setStatus(
      "Agreement updated. The current plan is " +
        names[result.current.tier] +
        ".",
    );
    refresh(() => router.refresh());
  }
  return (
    <div className="space-y-3 border-t border-border pt-5">
      <h3 className="font-semibold">Enterprise agreement</h3>
      {status && (
        <p role="status" className="text-sm font-medium text-success">
          {pending ? "Refreshing agreement…" : status}
        </p>
      )}
      {!pending &&
        (review?.destination ? (
          <Actions
            key={review.revision}
            review={review}
            usage={usage}
            saved={saved}
          />
        ) : (
          <p className="text-sm leading-6 text-muted-foreground">
            {current.tier !== "free"
              ? "Manual changes are unavailable during this subscription."
              : current.state === "expired"
                ? "Assignment requires a published Enterprise plan and a completed transition to Free."
                : "No published Enterprise plan is available to assign."}
          </p>
        ))}
    </div>
  );
}

function Actions({
  review,
  usage,
  saved,
}: {
  review: Review;
  usage: Usage;
  saved: (result: Review) => void;
}) {
  const { destination, current, organizationId } = review;
  const ending = destination?.tier === "free";
  const source = ending ? current : destination;
  const action = ending ? "Return to Free" : "Assign Enterprise";
  const [stage, setStage] = useState<"edit" | Change | null>(null);
  const [draft, setDraft] = useState<Limits | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (stage) {
      dialog.current?.showModal();
      title.current?.focus();
    } else dialog.current?.close();
  }, [stage]);
  if (!destination?.limits || !source?.limits)
    return <p>Terms unavailable. Reload before making changes.</p>;
  const target =
    stage && stage !== "edit" && stage.kind === "custom"
      ? { ...source, tier: "custom" as const, limits: stage.limits }
      : destination;
  function close() {
    setStage(null);
    setDraft(null);
    setError("");
  }
  async function confirm(change: Change) {
    if (busy || error) return;
    setBusy(true);
    try {
      const custom = change.kind === "custom";
      const body = custom
        ? enterpriseLimitDecision.parse({
            review,
            limits: change.limits,
            confirm: true,
          })
        : enterpriseDecision.parse({ ...review, confirm: true });
      const path =
        "platform/organizations/" +
        organizationId +
        "/enterprise" +
        (custom ? "/limits" : "");
      const result = enterpriseReview.parse(await command(path, "POST", body));
      dialog.current?.close();
      saved(result);
    } catch (e) {
      if (e instanceof AccessError) {
        window.location.reload();
        return;
      }
      setBusy(false);
      setError(
        e instanceof Error && e.constructor === Error
          ? e.message
          : "Could not confirm this change. Reload to check the current agreement.",
      );
    }
  }
  return (
    <>
      <p className="mb-4 text-sm leading-6 text-muted-foreground">
        {ending
          ? "Adjust this workspace’s limits or end its agreement."
          : "Apply the published Enterprise plan or set private limits for this workspace."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          variant={ending ? "secondary" : "primary"}
          onClick={() => setStage({ kind: "standard" })}
        >
          {action}
        </Button>
        <Button
          variant={ending ? "primary" : "secondary"}
          onClick={() => setStage("edit")}
        >
          <SlidersHorizontal size={16} aria-hidden />
          {ending ? "Edit limits" : "Customize limits"}
        </Button>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="agreement-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else close();
        }}
        className="m-auto max-h-[92dvh] w-[min(38rem,94vw)] overflow-auto rounded-2xl border border-border bg-card p-5 text-sm text-foreground shadow-xl backdrop:bg-slate-950/50 sm:p-6"
      >
        {stage && (
          <div className="grid gap-4">
            <div>
              <h2
                id="agreement-title"
                ref={title}
                tabIndex={-1}
                className="text-xl font-semibold tracking-tight outline-none"
              >
                {stage === "edit"
                  ? "Private limits"
                  : stage.kind === "custom"
                    ? "Review private limits"
                    : action}
              </h2>
              <p className="mt-2 font-medium wrap-anywhere">{review.name}</p>
              <p className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground">
                {organizationId}
              </p>
            </div>
            {stage === "edit" ? (
              <LimitsEditor
                initial={draft ?? source.limits}
                close={close}
                onReview={(limits) => {
                  setDraft(limits);
                  setStage({ kind: "custom", limits });
                }}
              />
            ) : (
              <form
                className="grid gap-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  void confirm(stage);
                }}
              >
                <Impact review={review} target={target} usage={usage} />
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    required
                    disabled={busy || !!error}
                    className={check}
                  />
                  I confirm these changes for this workspace.
                </label>
                {error && (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button disabled={busy} onClick={close}>
                    Cancel
                  </Button>
                  {error ? (
                    <Button
                      variant="primary"
                      onClick={() => window.location.reload()}
                    >
                      Reload agreement
                    </Button>
                  ) : (
                    <>
                      {stage.kind === "custom" && (
                        <Button
                          disabled={busy}
                          onClick={() => setStage("edit")}
                        >
                          Back to limits
                        </Button>
                      )}
                      <Button
                        type="submit"
                        disabled={busy}
                        variant={
                          ending && stage.kind === "standard"
                            ? "danger"
                            : "primary"
                        }
                      >
                        {busy ? "Saving…" : "Confirm change"}
                      </Button>
                    </>
                  )}
                </div>
              </form>
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
