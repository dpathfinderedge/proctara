"use client";
import { useState, type ReactNode } from "react";
import { useForm, type SubmitHandler } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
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
}: {
  fields: Field[];
  submit: string;
  run: (data: Record<string, string>) => Promise<string | void>;
  children?: ReactNode;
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
      className="identity-form"
      method="post"
      onSubmit={handleSubmit(send)}
      noValidate
    >
      <fieldset className="contents" disabled={!isReady || isSubmitting}>
        {fields.map((f) => (
          <label key={f.name}>
            {f.label}
            <input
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
        <button type="submit" disabled={!isReady || isSubmitting}>
          {isSubmitting ? "Working…" : submit}
        </button>
        {error && <p role="alert">{error}</p>}
        {feedback && <p role="status">{feedback}</p>}
      </fieldset>
    </form>
  );
}
