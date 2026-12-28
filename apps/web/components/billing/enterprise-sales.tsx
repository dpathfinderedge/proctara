import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, Clock3, Mail } from "lucide-react";
import type { z } from "zod";
import {
  enterpriseContact,
  enterpriseInquiry,
  type billingOverview,
} from "@proctara/contracts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiRequest } from "@/lib/identity";

type Contact = z.infer<typeof enterpriseContact>;
type Billing = z.infer<typeof billingOverview>;

function status(contact: Contact) {
  const { latest, preview } = contact;
  if (!latest) return null;
  if (latest.state === "failed")
    return "We couldn’t send the previous request. Review your email and try again.";
  if (latest.state === "queued")
    return preview
      ? "Preview queued for Mailpit."
      : "Request queued. We’ll update the status here.";
  return preview
    ? "Mailpit accepted the preview."
    : "The mail service accepted your workspace’s request.";
}

export function EnterpriseSales({
  contact,
  organizationId,
  userId,
}: {
  contact: Contact;
  organizationId: string;
  userId: string;
}) {
  const client = useQueryClient();
  const [requestKey, setRequestKey] = useState("");
  const panel = useRef<HTMLElement>(null);
  const queryKey = ["billing", organizationId, userId];
  const mutation = useMutation({
    retry: false,
    gcTime: 0,
    mutationFn: async () =>
      enterpriseContact.parse(
        await apiRequest(
          "identity/organization/enterprise-inquiries",
          "POST",
          enterpriseInquiry.parse({
            requestKey,
            expectedEmail: contact.email,
            preview: contact.preview,
            shareEmail: true,
          }),
          organizationId,
        ),
      ),
    onSuccess: async (updated) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData<Billing>(
        queryKey,
        (current) => current && { ...current, enterpriseContact: updated },
      );
      setRequestKey("");
      panel.current?.focus();
    },
    onError: () => client.invalidateQueries({ queryKey }),
  });
  const confirming = contact.canRequest && !!requestKey;
  const message = status(contact);
  function toggle(key: string) {
    mutation.reset();
    setRequestKey(key);
    panel.current?.focus();
  }
  return (
    <Card className="bg-gradient-to-br from-card via-card to-accent/60">
      <section
        ref={panel}
        tabIndex={-1}
        aria-labelledby="enterprise-heading"
        className="flex flex-col gap-5 rounded-lg lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex min-w-0 items-start gap-4">
          <span className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-primary sm:flex">
            <Building2 size={22} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="enterprise-heading">Enterprise plans</h2>
              {contact.preview && (
                <span className="rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-primary">
                  Local preview
                </span>
              )}
            </div>
            <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">
              {confirming ? (
                <>
                  {contact.preview
                    ? "Send a preview to Mailpit using "
                    : "Share your verified email with Proctara sales so they can contact you at "}
                  <strong className="font-medium text-foreground [overflow-wrap:anywhere]">
                    {contact.email}
                  </strong>
                  .{" "}
                  {contact.preview
                    ? "No email leaves this environment."
                    : "Your plan and billing stay the same."}
                </>
              ) : (
                "Talk to sales about learner capacity, storage and onboarding for your organization."
              )}
            </p>
            {!confirming && message && (
              <div
                role="status"
                className="mt-3 flex items-start gap-2 text-sm leading-5"
              >
                {contact.latest?.state === "queued" && (
                  <Clock3 size={16} className="mt-0.5 shrink-0" aria-hidden />
                )}
                {contact.latest?.state === "accepted" && (
                  <Check
                    size={16}
                    className="mt-0.5 shrink-0 text-primary"
                    aria-hidden
                  />
                )}
                <span>
                  {message}{" "}
                  {contact.latest && (
                    <time
                      className="text-muted-foreground"
                      dateTime={contact.latest.createdAt}
                    >
                      {new Date(contact.latest.createdAt).toLocaleString("en", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </time>
                  )}
                </span>
              </div>
            )}
            {confirming && mutation.error && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {mutation.error.message}
              </p>
            )}
          </div>
        </div>
        {confirming ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button disabled={mutation.isPending} onClick={() => toggle("")}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={mutation.isPending}
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending
                ? "Submitting…"
                : contact.preview
                  ? "Queue preview"
                  : "Send request"}
            </Button>
          </div>
        ) : (
          contact.canRequest && (
            <Button
              variant="primary"
              onClick={() => toggle(crypto.randomUUID())}
            >
              <Mail size={16} aria-hidden /> Contact sales
            </Button>
          )
        )}
      </section>
    </Card>
  );
}
