import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Clock3 } from "lucide-react";
import {
  accommodation,
  accommodationRequest,
  type assignmentRecipient,
} from "@proctara/contracts";
import type { z } from "zod";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { control, formLayout, toolsRow } from "@/components/ui/styles";
import { date, type Row } from "./shared";
import type { Scope } from "./picker";

function local(value: string) {
  const d = new Date(value);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
type Props = {
  row: Row;
  recipient: z.infer<typeof assignmentRecipient>;
  scope: Scope;
  disabled: boolean;
};
export function Timing({ row, recipient, scope, disabled }: Props) {
  const [editing, edit] = useState(false);
  const { timing } = recipient;
  const client = useQueryClient();
  const deadline = local(timing.deadline);
  const { register, handleSubmit, reset } = useForm({
    defaultValues: { extraMinutes: timing.extraMinutes, deadline },
  });
  const save = useMutation({
    mutationFn: async (values: { extraMinutes: number; deadline: string }) => {
      const next =
        values.deadline === deadline
          ? timing.deadline
          : new Date(values.deadline).toISOString();
      if (local(next) !== values.deadline)
        throw Error("Choose a valid local time.");
      if (
        next === timing.deadline &&
        values.extraMinutes === timing.extraMinutes
      )
        throw Error("Increase the time or extend the deadline first.");
      const input = accommodationRequest.parse({
        membershipId: recipient.id,
        revision: timing.revision,
        deadline: next,
        extraMinutes: values.extraMinutes,
      });
      return accommodation.parse(
        await apiRequest(
          "assignments/" + row.id + "/accommodations",
          "POST",
          input,
          scope.organizationId,
        ),
      );
    },
    onSuccess: () =>
      client.invalidateQueries({
        queryKey: ["assignments", scope.organizationId, scope.userId],
      }),
  });
  const open = row.status === "active" || row.status === "scheduled";
  return (
    <div className="w-full">
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        {timing.revision > 0 && (
          <span role="status" className="text-sm font-medium text-primary">
            {row.durationMinutes + timing.extraMinutes} min total · Due{" "}
            {date(timing.deadline)}
          </span>
        )}
        {open && !editing && (
          <Button
            variant="ghost"
            className="px-0"
            disabled={disabled}
            onClick={() => edit(true)}
          >
            <Clock3 size={16} />
            Adjust time<span className="sr-only"> for {recipient.name}</span>
          </Button>
        )}
      </div>
      {open && editing && (
        <form
          className={
            formLayout +
            " rounded-xl border border-border bg-muted/30 p-4 sm:grid-cols-2"
          }
          onSubmit={handleSubmit((values) => save.mutate(values))}
        >
          <h4 className="col-span-full font-semibold">
            Timing for {recipient.name}
          </h4>
          <label>
            Extra minutes above {row.durationMinutes} min
            <input
              type="number"
              required
              min={timing.extraMinutes}
              max={2147483647}
              className={control}
              {...register("extraMinutes", { valueAsNumber: true })}
            />
          </label>
          <label>
            Individual deadline
            <input
              required
              type="datetime-local"
              className={control}
              min={deadline}
              max={row.releaseAt ? local(row.releaseAt) : undefined}
              {...register("deadline")}
            />
          </label>
          <p className="col-span-full text-xs text-muted-foreground">
            Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}. Extra
            minutes do not move the deadline. You can only increase these
            limits.
          </p>
          {save.error && (
            <p role="alert" className="text-destructive">
              {save.error.message}
            </p>
          )}
          <div className={toolsRow + " col-span-full"}>
            <Button
              type="submit"
              variant="primary"
              disabled={save.isPending || disabled}
            >
              Save timing
            </Button>
            <Button
              disabled={save.isPending}
              onClick={() => {
                reset();
                save.reset();
                edit(false);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
