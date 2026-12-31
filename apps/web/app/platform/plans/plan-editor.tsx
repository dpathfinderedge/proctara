"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  canProposePrice,
  catalogReason,
  planCapability,
  planReview,
  planTerms,
  proposedPrice,
  revisePlan,
  formatBillingAmount,
} from "@proctara/contracts";
import { SlidersHorizontal } from "lucide-react";
import { names } from "@/components/billing/plans";
import { Button } from "@/components/ui/button";
import { control, check } from "@/components/ui/styles";
import { command, AccessError } from "@/lib/identity";
import { limitDefaults, LimitInputs, limitForm } from "../limit-fields";
import { Changes, labels } from "./terms";

type Review = z.infer<typeof planReview>;
type Draft = Pick<z.infer<typeof revisePlan>, "terms" | "reason" | "price">;

function kobo(text: string) {
  const [whole = "", part = ""] = text.split(".");
  return (whole + part.padEnd(2, "0")).replace(/^0+/, "");
}
const editor = z
  .object({
    limits: limitForm,
    bankImports: z.boolean(),
    capabilities: z.array(planCapability),
    reason: catalogReason,
    cadence: z.enum(["none", "monthly", "annual"]),
    amount: z.string().trim(),
  })
  .superRefine((value, ctx) => {
    if (
      value.capabilities.includes("webcamProctoring") &&
      !value.capabilities.includes("browserProctoring")
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["capabilities"],
        message: "Enable browser monitoring to include webcam evidence.",
      });
    }
    if (
      value.cadence !== "none" &&
      (!/^(0|[1-9]\d{0,16})(\.\d{1,2})?$/.test(value.amount) ||
        !proposedPrice.shape.amountMinor.safeParse(kobo(value.amount)).success)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message: "Enter a positive NGN amount with up to two decimal places.",
      });
    }
  });

function Edit({
  review,
  draft,
  close,
  next,
}: {
  review: Review;
  draft: Draft | null;
  close: () => void;
  next: (value: Draft) => void;
}) {
  const terms = draft?.terms ?? review.terms;
  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors },
  } = useForm<z.input<typeof editor>, unknown, z.output<typeof editor>>({
    resolver: zodResolver(editor),
    defaultValues: {
      limits: limitDefaults(terms.limits),
      bankImports: terms.bankImports,
      capabilities: terms.capabilities,
      reason: draft?.reason ?? "",
      cadence: draft?.price?.cadence ?? "none",
      amount: draft?.price
        ? String(BigInt(draft.price.amountMinor) / 100n) +
          "." +
          draft.price.amountMinor.padStart(2, "0").slice(-2)
        : "",
    },
  });
  const cadence = watch("cadence");
  const current = review.prices.find((price) => price.cadence === cadence);
  const submit = handleSubmit((values) => {
    const { reason, amount, cadence, ...configuration } = values;
    const proposed = planTerms.parse(configuration);
    const price =
      cadence === "none"
        ? null
        : proposedPrice.parse({ cadence, amountMinor: kobo(amount) });
    if (
      price &&
      current &&
      current.currency === "NGN" &&
      current.minorDigits === 2 &&
      price.amountMinor === current.amountMinor
    ) {
      setError(
        "amount",
        { message: "This price already applies." },
        { shouldFocus: true },
      );
      return;
    }
    const previous = review.terms;
    const sameFeatures = planCapability.options.every(
      (c) =>
        previous.capabilities.includes(c) === proposed.capabilities.includes(c),
    );
    if (
      !price &&
      sameFeatures &&
      previous.bankImports === proposed.bankImports &&
      JSON.stringify(previous.limits) === JSON.stringify(proposed.limits)
    ) {
      setError("root", {
        message: "Change at least one setting before reviewing.",
      });
      return;
    }
    next({ terms: proposed, reason, price });
  });
  return (
    <form noValidate className="grid gap-5" onSubmit={submit}>
      <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
        <legend className="mb-3 font-semibold">Included features</legend>
        {planCapability.options.map((c) => (
          <label key={c} className="flex items-center gap-2">
            <input
              className={check}
              type="checkbox"
              value={c}
              {...register("capabilities")}
            />
            {labels[c]}
          </label>
        ))}
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className={check}
            {...register("bankImports")}
          />
          Question bank imports
        </label>
        {errors.capabilities && (
          <p role="alert" className="col-span-full text-destructive">
            {errors.capabilities.message}
          </p>
        )}
      </fieldset>
      <fieldset className="grid min-w-0 gap-3 border-t border-border pt-2">
        <legend className="pr-3 font-semibold">Usage limits</legend>
        <LimitInputs
          register={(key) => register(`limits.${key}`)}
          errors={errors.limits ?? {}}
        />
      </fieldset>
      {canProposePrice(review) && (
        <fieldset className="grid min-w-0 gap-3 border-t border-border pt-2 sm:grid-cols-2">
          <legend className="pr-3 font-semibold">Proposed price</legend>
          <label className="grid content-start gap-1.5">
            Billing interval
            <select {...register("cadence")} className={control}>
              <option value="none">Keep existing prices</option>
              <option value="monthly">Monthly</option>
              <option value="annual">Annual</option>
            </select>
          </label>
          {cadence !== "none" && (
            <label className="grid gap-1.5">
              Amount (NGN)
              <input
                className={control}
                inputMode="decimal"
                aria-invalid={!!errors.amount}
                {...register("amount")}
              />
              {errors.amount && (
                <span role="alert" className="text-destructive">
                  {errors.amount.message}
                </span>
              )}
            </label>
          )}
          <p className="col-span-full text-muted-foreground">
            {current
              ? "Current proposal · " + formatBillingAmount(current) + ". "
              : ""}
            Saving a proposal does not publish a price or charge customers.
          </p>
        </fieldset>
      )}
      <label className="grid gap-1.5 font-medium">
        Reason for change
        <input
          {...register("reason")}
          className={control}
          maxLength={300}
          aria-invalid={!!errors.reason}
          autoComplete="off"
          placeholder="Describe why this change is needed"
        />
        {errors.reason && (
          <span role="alert" className="text-destructive">
            {errors.reason.message}
          </span>
        )}
      </label>
      {errors.root && (
        <p role="alert" className="text-destructive">
          {errors.root.message}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={close}>Cancel</Button>
        <Button type="submit" variant="primary">
          Review changes
        </Button>
      </div>
    </form>
  );
}

export function PlanEditor({ review: latest }: { review: Review }) {
  const router = useRouter();
  // Keep the reviewed terms pinned if a server refresh arrives mid-edit.
  const [review, setReview] = useState(latest);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [stage, setStage] = useState<"edit" | "review" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pending, refresh] = useTransition();
  useEffect(() => {
    if (stage) {
      dialog.current?.showModal();
      heading.current?.focus();
      dialog.current?.scrollTo(0, 0);
    } else dialog.current?.close();
  }, [stage]);
  function close() {
    setStage(null);
    setError("");
    setDraft(null);
  }
  async function save() {
    if (!draft || saving || error) return;
    setSaving(true);
    try {
      const body = revisePlan.parse({ review, ...draft, confirm: true });
      const saved = planReview.parse(
        await command(
          "platform/plans/" + review.tier + "/revisions",
          "POST",
          body,
        ),
      );
      close();
      setSuccess(names[saved.tier] + " settings saved.");
      refresh(() => router.refresh());
    } catch (e) {
      if (e instanceof AccessError) {
        window.location.reload();
        return;
      }
      setError(
        e instanceof Error && e.constructor === Error
          ? e.message
          : "Could not confirm the save. Reload and check the latest changes.",
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {success && (
          <span role="status" className="text-sm font-medium text-success">
            {success}
          </span>
        )}
        <Button
          variant="primary"
          disabled={pending || saving}
          onClick={() => {
            setReview(latest);
            setSuccess("");
            setStage("edit");
          }}
        >
          <SlidersHorizontal size={16} aria-hidden />
          Edit plan
        </Button>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="plan-edit-title"
        className="m-auto max-h-[92dvh] w-[min(40rem,94vw)] overflow-y-auto rounded-2xl border border-border bg-card p-5 text-sm text-foreground shadow-xl backdrop:bg-slate-950/50 sm:p-6"
        onCancel={(e) => {
          if (saving) e.preventDefault();
          else close();
        }}
      >
        {stage && (
          <div className="grid gap-5">
            <div>
              <h2
                id="plan-edit-title"
                ref={heading}
                tabIndex={-1}
                className="text-xl font-semibold tracking-tight outline-none"
              >
                {stage === "edit" ? "Edit " : "Review "}
                {names[review.tier]}
                {review.proposed ? " proposal" : " plan"}
              </h2>
              <p className="mt-2 leading-5 text-muted-foreground">
                {review.proposed
                  ? "This tier stays unpublished and unavailable for assignment."
                  : `Changes apply immediately to ${review.workspaces} workspaces. There are ${review.liveAttempts} exams in progress. Existing records and ongoing attempts stay intact. New activity follows the revised terms.`}
              </p>
            </div>
            {stage === "edit" ? (
              <Edit
                review={review}
                draft={draft}
                close={close}
                next={(value) => {
                  setDraft(value);
                  setStage("review");
                }}
              />
            ) : (
              draft && (
                <form
                  className="grid gap-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                  }}
                >
                  <Changes
                    previous={review.terms}
                    revised={draft.terms}
                    price={
                      draft.price && {
                        ...draft.price,
                        currency: "NGN",
                        minorDigits: 2,
                      }
                    }
                  />
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">
                      Reason for change
                    </p>
                    <p className="mt-1 wrap-anywhere">{draft.reason}</p>
                  </div>
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      required
                      disabled={saving || !!error}
                      className={check}
                    />
                    I confirm the changes to {names[review.tier]}.
                  </label>
                  {error && (
                    <p role="alert" className="text-destructive">
                      {error}
                    </p>
                  )}
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button onClick={close} disabled={saving}>
                      Cancel
                    </Button>
                    {error ? (
                      <Button
                        variant="primary"
                        onClick={() => window.location.reload()}
                      >
                        Reload plans
                      </Button>
                    ) : (
                      <>
                        <Button
                          onClick={() => setStage("edit")}
                          disabled={saving}
                        >
                          Back to editing
                        </Button>
                        <Button
                          variant="primary"
                          type="submit"
                          disabled={saving}
                        >
                          {saving ? "Saving…" : "Save revision"}
                        </Button>
                      </>
                    )}
                  </div>
                </form>
              )
            )}
          </div>
        )}
      </dialog>
    </>
  );
}
