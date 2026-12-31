import { z } from "zod";
import type { FieldErrors, UseFormRegisterReturn } from "react-hook-form";
import { enterpriseLimitDecision } from "@proctara/contracts";
import { control } from "@/components/ui/styles";
import { resources } from "./organizations/usage";

const quotas = enterpriseLimitDecision.shape.limits;
export type Limits = z.infer<typeof quotas>;
const decimal = z
  .string()
  .trim()
  .regex(/^(Unlimited|0|[1-9]\d{0,18})$/);
const count = decimal.transform((value) =>
  value === "Unlimited" ? null : Number(value),
);
const quotaFields = z.object({
  members: count,
  concurrentAttempts: count,
  assessments: count,
  questions: count,
  cohorts: count,
  storage: decimal.transform((value) => (value === "Unlimited" ? null : value)),
});
export const limitForm = quotaFields.pipe(quotas);

function edit(value: number | string | null) {
  return value === null ? "Unlimited" : String(value);
}
export function display(value: number | string | null) {
  return value === null ? "No limit" : BigInt(value).toLocaleString("en");
}

export function limitDefaults(initial: Limits) {
  return {
    members: edit(initial.members),
    concurrentAttempts: edit(initial.concurrentAttempts),
    assessments: edit(initial.assessments),
    questions: edit(initial.questions),
    cohorts: edit(initial.cohorts),
    storage: edit(initial.storage),
  };
}
export function LimitInputs({
  register,
  errors,
}: {
  register: (key: keyof Limits) => UseFormRegisterReturn;
  errors: FieldErrors<z.input<typeof limitForm>>;
}) {
  return (
    <>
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
    </>
  );
}
