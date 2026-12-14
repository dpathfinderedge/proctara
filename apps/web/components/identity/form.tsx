"use client";
import { Button } from "@/components/ui/button";
import { control, formLayout } from "@/components/ui/styles";
import { useState, type ReactNode } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { cn } from "@/lib/utils";
import { z } from "zod";
export type Field = {
  name: string;
  label: string;
  type?: "email" | "password" | "text";
  complete?: string;
  min?: number;
  max?: number;
  initial?: string;
};
export function ActionForm({
  fields,
  submit,
  run,
  children,
  onCancel,
  layout = "stack",
  variant = "primary",
}: {
  fields: Field[];
  submit: string;
  run: (data: Record<string, string>) => Promise<string | void>;
  children?: ReactNode;
  onCancel?: () => void;
  layout?: "stack" | "inline" | "columns";
  variant?: "primary" | "secondary" | "danger";
}) {
  const shape: Record<string, z.ZodString> = {};
  for (const field of fields) {
    let rule = z
      .string()
      .min(field.min ?? 1)
      .max(field.max ?? 256);
    if (field.type === "email") rule = rule.email();
    shape[field.name] = rule;
  }
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, isReady },
  } = useForm<Record<string, string>>({
    resolver: zodResolver(z.object(shape)),
    defaultValues: Object.fromEntries(
      fields.map((f) => [f.name, f.initial ?? ""]),
    ),
  });
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");
  const send: SubmitHandler<Record<string, string>> = async (data) => {
    setError("");
    setFeedback("");
    try {
      setFeedback((await run(data)) || "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    }
  };
  return (
    <form
      className={cn(
        formLayout,
        layout === "inline" &&
          "sm:flex sm:flex-wrap sm:items-end sm:[&_label]:flex-1 sm:[&_label]:basis-36 sm:[&_[role=status]]:basis-full sm:[&_[role=alert]]:basis-full",
        layout === "columns" && "sm:grid-cols-2",
      )}
      method="post"
      onSubmit={handleSubmit(send)}
      noValidate
    >
      <fieldset className="contents" disabled={!isReady || isSubmitting}>
        {fields.map((f) => (
          <label key={f.name}>
            {f.label}
            <input
              className={control}
              {...register(f.name)}
              disabled={!isReady}
              type={f.type ?? "text"}
              autoComplete={f.complete ?? "off"}
              aria-invalid={!!errors[f.name]}
            />
            {errors[f.name] && (
              <small>
                {String(errors[f.name]?.message ?? "Check this field.")}
              </small>
            )}
          </label>
        ))}
        {children}
        <div
          className={
            onCancel
              ? "col-span-full flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4"
              : "contents"
          }
        >
          {onCancel && <Button onClick={onCancel}>Cancel</Button>}
          <Button
            variant={variant}
            className={cn(
              "justify-self-start",
              layout === "columns" && "col-span-full",
              layout === "inline" && "min-h-11",
            )}
            type="submit"
            disabled={!isReady || isSubmitting}
          >
            {isSubmitting ? "Working…" : submit}
          </Button>
        </div>
        {error && <p role="alert">{error}</p>}
        {feedback && <p role="status">{feedback}</p>}
      </fieldset>
    </form>
  );
}
