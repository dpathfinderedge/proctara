import { Reminders } from "./reminders";
import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { CalendarClock, UserPlus } from "lucide-react";
import {
  assignmentEdit,
  assignmentRow,
  type learnerRow,
} from "@proctara/contracts";
import type { z } from "zod";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { control, formLayout, toolsRow } from "@/components/ui/styles";
import { local, type Row } from "./shared";
import { Picker, type Scope } from "./picker";

type Learner = z.infer<typeof learnerRow>;
type Props = {
  scope: Scope;
  row: Row;
  disabled: boolean;
  first: () => void;
  children: (
    remove: (learner: Learner) => ReactNode,
    busy: boolean,
  ) => ReactNode;
};
type Mode = "schedule" | "add" | Learner;
function utc(value: string, original: string) {
  if (value === local(original)) return original;
  const result = new Date(value).toISOString();
  if (local(result) !== value) throw Error("Choose a valid local time.");
  return result;
}
export function AssignmentEdits({
  scope,
  row,
  disabled,
  first,
  children,
}: Props) {
  const [mode, show] = useState<Mode>();
  const [learners, select] = useState<string[]>([]);
  const client = useQueryClient();
  const scheduled = row.status === "scheduled";
  const open = row.canEditSchedule;
  const { register, handleSubmit, reset } = useForm({
    defaultValues: {
      reminderMinutes: Number(row.reminderMinutes),
      start: local(row.startsAt),
      end: local(row.endsAt),
    },
  });
  const save = useMutation({
    mutationFn: async (values: {
      reminderMinutes: number;
      start: string;
      end: string;
    }) => {
      if (!mode) throw Error("Select an edit.");
      const change =
        mode === "schedule"
          ? {
              action: mode,
              reminderMinutes: values.reminderMinutes,
              startsAt: utc(values.start, row.startsAt),
              endsAt: utc(values.end, row.endsAt),
            }
          : mode === "add"
            ? { action: mode, learners }
            : { action: "remove", membershipId: mode.id };
      const input = assignmentEdit.parse({ ...change, revision: row.revision });
      return assignmentRow.parse(
        await apiRequest(
          "assignments/" + row.id,
          "PATCH",
          input,
          scope.organizationId,
        ),
      );
    },
    onSuccess: async () => {
      if (mode !== "schedule") first();
      await client.invalidateQueries({
        queryKey: ["assignments", scope.organizationId, scope.userId],
      });
    },
  });
  const busy = disabled || save.isPending;
  const cancel = () => {
    reset();
    select([]);
    save.reset();
    show(undefined);
  };
  return (
    <>
      {!open && row.status === "active" && (
        <p className="text-sm text-muted-foreground">
          The regular deadline has passed. Only individual extensions remain
          open.
        </p>
      )}
      {open && !mode && (
        <div className={toolsRow}>
          <Button disabled={busy} onClick={() => show("schedule")}>
            <CalendarClock size={16} />
            {scheduled ? "Edit schedule" : "Deadline & reminders"}
          </Button>
          <Button disabled={busy} onClick={() => show("add")}>
            <UserPlus size={16} />
            Add learners
          </Button>
        </div>
      )}
      {open && mode && (
        <form
          className={
            formLayout +
            " rounded-xl border border-border bg-muted/30 p-4 sm:p-5"
          }
          onSubmit={handleSubmit((values) => save.mutate(values))}
        >
          {mode === "schedule" ? (
            <>
              <h3>{scheduled ? "Edit schedule" : "Deadline & reminders"}</h3>
              <div className="grid min-w-0 gap-4 md:grid-cols-2">
                <label>
                  Assignment start
                  <input
                    className={control}
                    readOnly={!scheduled}
                    type="datetime-local"
                    required
                    {...register("start")}
                  />
                </label>
                <label>
                  Assignment deadline
                  <input
                    className={control}
                    type="datetime-local"
                    required
                    max={row.releaseAt ? local(row.releaseAt) : undefined}
                    {...register("end")}
                  />
                </label>
              </div>
              <Reminders
                field={register("reminderMinutes", { valueAsNumber: true })}
              />
              <p className="text-sm text-muted-foreground">
                Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}.
                Changes apply to{" "}
                {row.count === 1
                  ? "one recipient"
                  : "all " + row.count + " recipients"}
                . Later individual deadlines stay in place.
              </p>
            </>
          ) : mode === "add" ? (
            <>
              <h3>Add learners</h3>
              <Picker
                {...scope}
                assignmentId={row.id}
                kind="learners"
                ids={learners}
                change={select}
              />
              <p className="text-sm text-muted-foreground">
                Selected learners join this version with its current schedule.
                Previous extra time and later deadlines are restored.
              </p>
            </>
          ) : (
            <>
              <h3 className="wrap-anywhere">Remove {mode.name}?</h3>
              <p className="text-sm wrap-anywhere">
                {mode.email} will lose access to this assignment. Their timing
                history is kept.
              </p>
            </>
          )}
          {save.error && (
            <p role="alert" className="text-destructive">
              {save.error.message}
            </p>
          )}
          <div className={toolsRow}>
            <Button
              type="submit"
              variant={typeof mode === "object" ? "danger" : "primary"}
              disabled={busy || (mode === "add" && !learners.length)}
            >
              {mode === "schedule"
                ? "Save schedule"
                : mode === "add"
                  ? "Add selected (" + learners.length + ")"
                  : "Confirm removal"}
            </Button>
            <Button onClick={cancel} disabled={save.isPending}>
              Discard changes
            </Button>
          </div>
        </form>
      )}
      {children(
        (learner) =>
          scheduled && row.count > 1 && !mode ? (
            <Button
              variant="ghost"
              className="px-0 text-destructive"
              disabled={busy}
              onClick={() => show(learner)}
            >
              Remove<span className="sr-only"> {learner.name}</span>
            </Button>
          ) : null,
        busy || !!mode,
      )}
    </>
  );
}
