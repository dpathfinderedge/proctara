"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { inquiryReceipt, publicInquiry } from "@proctara/contracts";
import type { z } from "zod";
import { command, RetryAfterError } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { control } from "@/components/ui/styles";
import { CheckCircle2 } from "lucide-react";
type Input = z.infer<typeof publicInquiry>;
export function ReloadPlans() {
  return (
    <button
      type="button"
      className="underline"
      onClick={() => window.location.reload()}
    >
      Reload pricing
    </button>
  );
}
export function Contact({ preview }: { preview: boolean }) {
  const [receipt, setReceipt] = useState<z.infer<typeof inquiryReceipt> | null>(
    null,
  );
  const {
    register,
    handleSubmit,
    setError,
    formState: { isSubmitting, errors },
  } = useForm<Input>({
    resolver: zodResolver(publicInquiry),
    defaultValues: { interest: "demo", learners: "1–50" },
  });
  const send = handleSubmit(async (input) => {
    try {
      setReceipt(
        inquiryReceipt.parse(await command("public/inquiries", "POST", input)),
      );
    } catch (error) {
      setError("root", {
        message:
          error instanceof RetryAfterError
            ? "Too many requests. Try again in ten minutes."
            : "We couldn’t confirm your request. Please try again later.",
      });
    }
  });
  if (receipt)
    return (
      <div
        role="status"
        className="grid gap-3 rounded-xl border border-border bg-card p-6"
      >
        <CheckCircle2 className="text-success" aria-hidden />
        <h3 className="text-lg font-semibold">
          {receipt.preview ? "Demo inquiry queued locally" : "Inquiry queued"}
        </h3>
        <p>
          {receipt.preview
            ? "This preview uses a local test inbox. No sales team will receive your request."
            : "Your contact details are queued for our team. Delivery is still pending."}
        </p>
      </div>
    );
  return (
    <form
      method="post"
      aria-label="Contact Proctara"
      noValidate
      onSubmit={send}
      className="grid min-w-0 gap-4 rounded-2xl border border-border bg-card p-5 sm:grid-cols-2 sm:p-7 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:font-medium"
    >
      {preview && (
        <p className="col-span-full rounded-lg bg-accent p-3 text-xs text-primary">
          Preview only. Use a test email. Requests go to a local test inbox.
        </p>
      )}
      <label className="col-span-full">
        Work email
        <input
          autoComplete="email"
          type="email"
          placeholder="you@company.com"
          className={control}
          {...register("email")}
          aria-invalid={!!errors.email}
          aria-describedby={errors.email ? "email-error" : undefined}
        />
      </label>
      {errors.email && (
        <p
          role="alert"
          id="email-error"
          className="col-span-full text-destructive"
        >
          Enter a valid work email.
        </p>
      )}
      <label>
        Interested in
        <select className={control} {...register("interest")}>
          <option value="demo">Product demo</option>
          <option value="pricing">Plan comparison</option>
          <option value="enterprise">Enterprise</option>
        </select>
      </label>
      <label>
        Learners
        <select className={control} {...register("learners")}>
          {publicInquiry.shape.learners.options.map((size) => (
            <option key={size}>{size}</option>
          ))}
        </select>
      </label>
      <p className="col-span-full text-xs text-muted-foreground">
        We use these details to respond to your inquiry.{" "}
        <a className="text-primary underline" href="/privacy">
          Privacy information
        </a>
      </p>
      <Button
        variant="primary"
        className="col-span-full min-h-11"
        type="submit"
        disabled={isSubmitting}
      >
        {isSubmitting ? "Submitting…" : "Send inquiry"}
      </Button>
      {errors.root && (
        <p role="alert" className="col-span-full text-destructive">
          {errors.root.message}
        </p>
      )}
    </form>
  );
}
