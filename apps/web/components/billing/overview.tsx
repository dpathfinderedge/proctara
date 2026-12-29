"use client";
import { TestPayments } from "./test-payments";
import { PaymentHistory } from "./payment-history";
import { EnterpriseSales } from "./enterprise-sales";
import { ProfessionalTrial } from "./professional-trial";
import { useQuery } from "@tanstack/react-query";
import { billingOverview } from "@proctara/contracts";
import type { z } from "zod";
import {
  ArrowDown,
  Timer,
  CalendarClock,
  BookOpen,
  ClipboardList,
  HardDrive,
  History,
  Layers3,
  RefreshCw,
  Users,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Comparison, money, names, size } from "./comparison";

type Data = z.infer<typeof billingOverview>;
type Terms = Pick<Data["current"], "state" | "periodEnd" | "price">;
const states = {
  free: "Free forever",
  manual: "Managed separately",
  trial: "Trial",
  active: "Active",
  pastDue: "Past due",
  cancelling: "Cancellation scheduled",
  expired: "Expired",
};
const dates = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});
function date(iso: string) {
  return dates.format(new Date(iso));
}
function description({ state, periodEnd, price }: Terms) {
  if (state === "free")
    return "No payment card required. This plan has no expiry date.";
  if (state === "expired")
    return "Your previous access ended. Your workspace is now on Free.";
  if (state === "manual")
    return "Your organization has a separate plan arrangement.";
  const until = periodEnd ? date(periodEnd) : "";
  if (state === "trial") return "Trial ends " + until;
  const cost = price
    ? money(price) + (price.cadence === "annual" ? " per year" : " per month")
    : "";
  if (state === "pastDue")
    return cost + " · Payment past due. Grace period ends " + until;
  return (
    cost +
    (state === "cancelling" ? " · Access ends " : " · Current period ends ") +
    until
  );
}

const rows: [keyof Data["usage"], string, LucideIcon][] = [
  ["members", "Active members", Users],
  ["concurrentAttempts", "Exams in progress", Timer],
  ["assessments", "Active assessments", ClipboardList],
  ["questions", "Bank questions", BookOpen],
  ["cohorts", "Active cohorts", Layers3],
  ["storage", "Storage", HardDrive],
];
function amount(value: string | number) {
  return typeof value === "string" ? size(value) : value.toLocaleString("en");
}
function AccessImpact({ data }: { data: Data }) {
  if (!data.affectedAssignments.length) return null;
  return (
    <Card role="region" aria-label="Proctored exams to review">
      <h2 className="flex items-center gap-2">
        <CalendarClock size={19} aria-hidden className="text-primary" />
        Proctored exams to review
      </h2>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">
        {data.current.periodEnd
          ? "If access ends on " +
            date(data.current.periodEnd) +
            ", Free will restrict new starts for these assignments."
          : "Free restricts new starts for these assignments."}{" "}
        Ask instructors to review the schedule or arrange an alternative. Exams
        already in progress can continue.
      </p>
      <ul className="mt-4 divide-y divide-border border-t border-border">
        {data.affectedAssignments.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-3 pb-3 text-sm last:pb-0"
          >
            <span className="font-medium">
              {item.security === "webcam" ? "Webcam" : "Browser"} ·{" "}
              <span className="font-mono text-xs">{item.id.slice(0, 8)}</span>
            </span>
            <span className="text-muted-foreground">
              {date(item.startsAt)} – {date(item.endsAt)}
            </span>
          </li>
        ))}
      </ul>
      {data.moreAffected && (
        <p className="mt-4 text-sm text-muted-foreground">
          Showing the first five affected assignments.
        </p>
      )}
    </Card>
  );
}
function Usage({ data }: { data: Data }) {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Workspace usage</h2>
        <span className="text-xs text-muted-foreground">
          As of {date(data.asOf)}
        </span>
      </div>
      <dl className="mt-4 divide-y divide-border">
        {rows.map(([key, label, Icon]) => {
          const used = data.usage[key];
          const max = data.current.limits?.[key];
          const restricted =
            key === "cohorts" &&
            !data.current.capabilities.includes("cohortManagement");
          const capped = !restricted && max != null;
          const full = capped && BigInt(used) >= BigInt(max);
          return (
            <div
              key={key}
              className="grid gap-1.5 py-3.5 sm:grid-cols-[1fr_auto] sm:items-center"
            >
              <dt className="flex items-center gap-2.5 text-sm font-medium">
                <Icon size={16} className="text-muted-foreground" aria-hidden />
                {label}
              </dt>
              <dd className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-6 text-sm tabular-nums sm:justify-end sm:pl-0">
                <span className="font-semibold">{amount(used)}</span>
                <span className="text-muted-foreground">
                  {restricted
                    ? "Unavailable"
                    : max === undefined
                      ? "Pending"
                      : max === null
                        ? "No cap set"
                        : "of " + amount(max)}
                </span>
                {full && (
                  <span className="font-medium text-destructive">
                    {BigInt(used) > BigInt(max)
                      ? "Over limit"
                      : "Limit reached"}
                  </span>
                )}
              </dd>
              {capped && BigInt(max) > 0n && (
                <progress
                  aria-label={label}
                  value={Math.min(Number(used), Number(max))}
                  max={Number(max)}
                  className="mt-1 h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted accent-primary sm:col-span-2 [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary"
                />
              )}
            </div>
          );
        })}
      </dl>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">
        Members include every active role. Archived items are excluded. Storage
        includes pending reservations. Limits apply to new usage.
      </p>
    </Card>
  );
}

function Timeline({ data }: { data: Data }) {
  return (
    <Card>
      <h2 className="flex items-center gap-2">
        <History size={18} className="text-primary" aria-hidden />
        Subscription history
      </h2>
      <p className="text-sm text-muted-foreground">
        Up to ten recent plan records, newest first.
      </p>
      {data.history.length === 0 ? (
        <p className="mt-5 text-sm">No subscription records yet.</p>
      ) : (
        <ol className="mt-4 divide-y divide-border">
          {data.history.map((event, index) => (
            <li
              key={event.recordedAt + index}
              className="flex flex-wrap items-start justify-between gap-2 py-3 text-sm last:pb-0"
            >
              <div>
                <p className="font-medium">
                  {names[event.tier]} · {states[event.state]}
                </p>
                {event.baseline && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Existing plan when tracking began
                  </p>
                )}
                {(event.price || event.periodEnd) && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {description(event)}
                  </p>
                )}
              </div>
              <time
                dateTime={event.recordedAt}
                className="text-xs text-muted-foreground"
              >
                {date(event.recordedAt)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

export function BillingOverview({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const query = useQuery<Data>({
    queryKey: ["billing", organizationId, userId],
    refetchInterval: ({ state }) => {
      if (!state.data || state.error) return false;
      const now = Date.parse(state.data.asOf);
      const end = state.data.current.periodEnd;
      const inquiry = state.data.enterpriseContact?.latest;
      const checking =
        inquiry?.state === "queued" &&
        now - Date.parse(inquiry.createdAt) < 60000;
      if (!end) return checking ? 5000 : false;
      return Math.min(
        checking ? 5000 : 2147483647,
        Math.max(1000, Date.parse(end) - now + 250),
      );
    },
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      billingOverview.parse(
        await apiRequest(
          "identity/organization/billing",
          "GET",
          undefined,
          organizationId,
          signal,
        ),
      ),
  });
  const { data } = query;
  if (query.isPending)
    return <Card role="status">Loading plan and usage…</Card>;
  if (query.error || !data)
    return (
      <Card>
        <p role="alert">
          {query.error?.message ?? "Billing details are unavailable."}
        </p>
        <Button className="mt-4" onClick={() => query.refetch()}>
          Try again
        </Button>
      </Card>
    );
  const plan = data.current;
  return (
    <>
      <div className="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.4fr)]">
        <Card
          id="current-plan"
          tabIndex={-1}
          aria-label="Current plan"
          role="region"
          className="flex flex-col items-start bg-gradient-to-br from-accent/70 via-card to-card"
        >
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2">
              <WalletCards size={19} className="text-primary" aria-hidden />
              Current plan
            </h2>
            <Button
              variant="ghost"
              disabled={query.isFetching}
              onClick={() => query.refetch()}
              className="px-2"
            >
              <RefreshCw
                className={query.isFetching ? "motion-safe:animate-spin" : ""}
                size={15}
                aria-hidden
              />
              Refresh
            </Button>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <p className="text-3xl font-semibold tracking-tight">
              {names[plan.tier]}
            </p>
            <span className="rounded-full border border-primary/20 bg-accent px-2.5 py-1 text-xs font-semibold text-primary">
              {plan.state === "free" ? "Permanent" : states[plan.state]}
            </span>
          </div>
          <p
            role="status"
            className="mt-3 mb-6 text-sm leading-6 text-muted-foreground"
          >
            {description(plan)}
            {plan.state === "trial" &&
              ". Your workspace returns to Free automatically, with no charge."}
          </p>
          {data.catalog.length > 1 && (
            <a
              href="#compare-plans"
              className="mt-auto inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:brightness-110"
            >
              Compare plans <ArrowDown size={16} aria-hidden />
            </a>
          )}
        </Card>
        <Usage data={data} />
      </div>
      {data.trialOffer && (
        <ProfessionalTrial
          key={JSON.stringify([organizationId, userId])}
          offer={data.trialOffer}
          organizationId={organizationId}
          userId={userId}
        />
      )}
      <AccessImpact data={data} />
      <Comparison data={data} />
      {data.enterpriseContact && (
        <EnterpriseSales
          key={JSON.stringify([
            organizationId,
            userId,
            data.enterpriseContact.email,
            data.enterpriseContact.preview,
          ])}
          contact={data.enterpriseContact}
          organizationId={organizationId}
          userId={userId}
        />
      )}
      <PaymentHistory
        key={JSON.stringify(["payments", organizationId, userId])}
        organizationId={organizationId}
        userId={userId}
      />
      <TestPayments
        key={organizationId + ":" + userId}
        organizationId={organizationId}
        userId={userId}
      />
      <Timeline data={data} />
    </>
  );
}
