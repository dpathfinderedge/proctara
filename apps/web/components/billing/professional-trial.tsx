import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarDays } from "lucide-react";
import {
  startTrialRequest,
  trialActivation,
  type professionalTrial,
} from "@proctara/contracts";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiRequest } from "@/lib/identity";

export function ProfessionalTrial({
  offer,
  organizationId,
  userId,
}: {
  offer: z.infer<typeof professionalTrial>;
  organizationId: string;
  userId: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const client = useQueryClient();
  const router = useRouter();
  const refresh = () =>
    client.invalidateQueries({ queryKey: ["billing", organizationId, userId] });
  const start = useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async () =>
      trialActivation.parse(
        await apiRequest(
          "identity/organization/trials",
          "POST",
          startTrialRequest.parse({ ...offer, confirm: true }),
          organizationId,
        ),
      ),
    onSuccess: async () => {
      await refresh();
      router.refresh();
      document.getElementById("current-plan")?.focus();
    },
    onError: refresh,
  });
  function review(open: boolean) {
    start.reset();
    setConfirming(open);
    panel.current?.focus();
  }
  return (
    <Card className="bg-gradient-to-br from-card via-card to-accent/60">
      <section
        ref={panel}
        tabIndex={-1}
        aria-label="Professional trial"
        className="flex flex-col gap-5 rounded-lg lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex min-w-0 items-start gap-4">
          <span className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-primary sm:flex">
            <CalendarDays size={22} aria-hidden />
          </span>
          <div>
            <h2>
              {confirming
                ? "Start your workspace’s only trial?"
                : "Try Professional for " + offer.days + " days"}
            </h2>
            <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">
              {confirming
                ? "Professional starts immediately for everyone in this workspace. After " +
                  offer.days +
                  " days, you’ll return to Free automatically. No card or payment is required."
                : "Explore Professional with your team. No card required. Your workspace returns to Free automatically, with no charge."}
            </p>
            {confirming && (
              <p className="mt-2 max-w-xl text-sm leading-6">
                Once the trial ends, exams in progress can finish. New exam
                starts follow Free plan limits.
              </p>
            )}
            {start.error && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {start.error.message}
              </p>
            )}
          </div>
        </div>
        {confirming ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button disabled={start.isPending} onClick={() => review(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={start.isPending}
              onClick={() => start.mutate()}
            >
              {start.isPending
                ? "Starting…"
                : "Start " + offer.days + "-day trial"}
            </Button>
          </div>
        ) : (
          <Button variant="primary" onClick={() => review(true)}>
            Review trial <ArrowRight size={16} aria-hidden />
          </Button>
        )}
      </section>
    </Card>
  );
}
