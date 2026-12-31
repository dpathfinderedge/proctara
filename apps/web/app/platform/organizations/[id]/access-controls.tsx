"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  accessDecision,
  accessReason,
  accessRecord,
  type organizationAccess,
} from "@proctara/contracts";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { control, check } from "@/components/ui/styles";
import { AccessError, command } from "@/lib/identity";

type Access = z.infer<typeof organizationAccess>;
const titles: Record<Access, string> = {
  suspended: "Suspend organization",
  emergency: "Emergency suspension",
  active: "Reactivate organization",
};
const formSchema = z.object({
  reason: accessReason,
  confirm: z.boolean().refine(Boolean, "Confirm that you reviewed the impact."),
  emergencyConfirmed: z.boolean(),
});
type Review = {
  id: string;
  name: string;
  access: Access;
  revision: number;
  members: number;
  attempts: number;
};

export function AccessControls({ review }: { review: Review }) {
  const { id, name, access, revision, members, attempts } = review;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState<Access | null>(null);
  const [message, setMessage] = useState("");
  const [refreshing, refresh] = useTransition();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: { reason: "", confirm: false, emergencyConfirmed: false },
  });
  const busy = refreshing || isSubmitting;
  const emergency = target === "emergency";
  const restoring = target === "active";
  useEffect(() => {
    if (target) dialog.current?.showModal();
    else dialog.current?.close();
  }, [target]);
  function open(next: Access) {
    reset();
    setMessage("");
    setTarget(next);
  }
  const submit = handleSubmit(async (values) => {
    if (!target) return;
    if (emergency && !values.emergencyConfirmed) {
      setError(
        "emergencyConfirmed",
        { message: "Confirm the impact on ongoing exams." },
        { shouldFocus: true },
      );
      return;
    }
    const body = accessDecision.parse({
      ...values,
      confirm: true,
      organizationId: id,
      revision,
      access: target,
      members,
      attempts,
    });
    try {
      const result = accessRecord.parse(
        await command("platform/organizations/" + id + "/access", "POST", body),
      );
      setTarget(null);
      setMessage(
        result.access === "active"
          ? "Organization reactivated."
          : "Organization suspended.",
      );
      refresh(() => router.refresh());
    } catch (error) {
      if (error instanceof AccessError) {
        window.location.reload();
        return;
      }
      setError("root", {
        message:
          error instanceof Error &&
          !(error instanceof z.ZodError) &&
          !(error instanceof TypeError) &&
          !(error instanceof SyntaxError)
            ? error.message
            : "Could not confirm this change. Reload the page before trying again.",
      });
    }
  });
  return (
    <>
      {access === "active" ? (
        <>
          {attempts > 0 && (
            <p className="text-sm text-muted-foreground">
              Wait for live exams to finish before suspending this organization.
              Emergency suspension is reserved for abuse or security incidents.
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              disabled={busy || attempts > 0}
              onClick={() => open("suspended")}
            >
              Suspend organization
            </Button>
            <Button
              disabled={busy}
              variant="danger"
              onClick={() => open("emergency")}
            >
              <ShieldAlert size={16} aria-hidden />
              Emergency suspension
            </Button>
          </div>
        </>
      ) : (
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => open("active")}
        >
          Reactivate organization
        </Button>
      )}
      {message && (
        <p role="status" className="text-sm font-medium text-success">
          {message}
        </p>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="access-title"
        aria-describedby="access-impact"
        onCancel={(event) => {
          if (busy) event.preventDefault();
          else setTarget(null);
        }}
        className="m-auto max-h-[90dvh] w-[min(32rem,92vw)] overflow-auto rounded-2xl border border-border bg-card p-5 text-foreground shadow-xl backdrop:bg-slate-950/50 sm:p-6"
      >
        {target && (
          <form onSubmit={submit} noValidate className="grid gap-4 text-sm">
            <div>
              <h2
                id="access-title"
                className="text-xl font-semibold tracking-tight"
              >
                {titles[target]}
              </h2>
              <p className="mt-2 font-medium wrap-anywhere">{name}</p>
              <p className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground">
                {id}
              </p>
            </div>
            <div
              id="access-impact"
              className="grid gap-2 rounded-xl bg-background p-4 leading-5"
            >
              <p className="font-semibold">
                Active members · {members} &nbsp; Live exams · {attempts}
              </p>
              <p>
                {restoring
                  ? "Eligible members regain access under their current roles and plan. Exams can resume only before their original deadlines."
                  : "This blocks member access, invitation acceptance and new exam starts in this workspace. Live connections will be disconnected."}
              </p>
              {emergency && (
                <p className="font-semibold text-destructive">
                  For security or abuse incidents only. Learners lose exam
                  access immediately. Deadlines continue and only saved answers
                  are retained.
                </p>
              )}
              <p className="text-muted-foreground">
                Memberships, records, billing and other workspaces stay
                unchanged.
              </p>
            </div>
            <label className="grid gap-1.5 font-medium">
              Reason for change
              <input
                {...register("reason")}
                className={control}
                maxLength={500}
                aria-invalid={!!errors.reason}
                aria-describedby="reason-help"
                disabled={busy}
              />
            </label>
            <p id="reason-help" className="-mt-2 text-xs text-muted-foreground">
              Recorded in operator history. Use 5–500 characters. Omit personal
              details and secrets.
            </p>
            {errors.reason && (
              <p role="alert" className="text-destructive">
                {errors.reason.message}
              </p>
            )}
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className={check + " mt-1"}
                disabled={busy}
                {...register("confirm")}
              />
              I reviewed the organization and the impact of this change.
            </label>
            {errors.confirm && (
              <p role="alert" className="text-destructive">
                {errors.confirm.message}
              </p>
            )}
            {emergency && (
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className={check + " mt-1"}
                  disabled={busy}
                  {...register("emergencyConfirmed")}
                />
                I authorize immediate interruption of live exams for a security
                or abuse incident.
              </label>
            )}
            {errors.emergencyConfirmed && (
              <p role="alert" className="text-destructive">
                {errors.emergencyConfirmed.message}
              </p>
            )}
            {errors.root && (
              <div role="alert" className="grid gap-2 text-destructive">
                <p>{errors.root.message}</p>
                <Button onClick={() => window.location.reload()}>
                  Reload organization
                </Button>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button disabled={busy} onClick={() => setTarget(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy || !!errors.root}
                variant={restoring ? "primary" : "danger"}
              >
                {busy
                  ? "Saving…"
                  : restoring
                    ? "Confirm reactivation"
                    : emergency
                      ? "Confirm emergency suspension"
                      : "Confirm suspension"}
              </Button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
