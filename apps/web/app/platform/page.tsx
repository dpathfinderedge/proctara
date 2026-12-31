import { notFound } from "next/navigation";
import {
  Building2,
  Timer,
  ReceiptText,
  MonitorPlay,
  RefreshCw,
  CircleCheck,
  CircleAlert,
} from "lucide-react";
import { platformOverview } from "@proctara/contracts";
import { Card } from "@/components/ui/card";
import { protectedRead } from "@/lib/current-user";

const number = new Intl.NumberFormat("en");
const timestamp = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

export default async function Platform() {
  const data = await protectedRead("platform", platformOverview);
  if (!data) notFound();
  const metrics = [
    {
      label: "Organizations",
      value: data.organizations,
      Icon: Building2,
      detail: "All workspaces",
    },
    {
      label: "Active trials",
      value: data.trials,
      Icon: Timer,
      detail: "Professional",
    },
    {
      label: "Payments",
      value: data.payments,
      Icon: ReceiptText,
      detail: "Settled in 30 days",
    },
    {
      label: "Live exams",
      value: data.exams,
      Icon: MonitorPlay,
      detail: "Active attempts",
    },
  ];
  const statuses = [
    { name: "Free", value: data.free, color: "bg-slate-400" },
    { name: "Active paid", value: data.active, color: "bg-primary" },
    { name: "Trial", value: data.trials, color: "bg-sky-500" },
    { name: "Manual", value: data.manual, color: "bg-teal-500" },
    { name: "Cancelling", value: data.cancelling, color: "bg-amber-500" },
    { name: "Past due", value: data.pastDue, color: "bg-destructive" },
  ];
  const alerts = [
    {
      name: "Past due",
      detail: "Organizations in the renewal grace period",
      value: data.pastDue,
    },
    {
      name: "Overdue exams",
      detail: "Attempts awaiting finalization after deadline",
      value: data.overdue,
    },
    {
      name: "Email retries",
      detail: "Queued messages with multiple attempts",
      value: data.mailRetries,
    },
  ];
  const attention = alerts.some((item) => item.value > 0);
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Platform overview
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Updated{" "}
            <time dateTime={data.asOf}>
              {timestamp.format(new Date(data.asOf))}
            </time>
          </p>
        </div>
        <a
          href="/platform"
          aria-label="Refresh overview"
          className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-border bg-card px-3.5 text-sm font-medium hover:bg-accent"
        >
          <RefreshCw size={16} aria-hidden />
          Refresh
        </a>
      </header>
      <dl className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
        {metrics.map(({ label, value, Icon, detail }) => (
          <Card key={label} className="p-4 sm:p-5">
            <dt className="flex flex-wrap-reverse items-center justify-between gap-2 text-sm font-medium">
              {label}
              <span className="rounded-lg bg-accent p-2 text-primary max-sm:hidden">
                <Icon size={18} aria-hidden />
              </span>
            </dt>
            <dd className="mt-3 text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
              {number.format(value)}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground sm:text-sm">
              {detail}
            </dd>
          </Card>
        ))}
      </dl>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <h2 className="text-lg font-semibold tracking-tight">
            Subscription status
          </h2>
          <p className="text-sm text-muted-foreground">
            {data.organizations
              ? "One current status per organization"
              : "No organizations registered yet."}
          </p>
          <div
            className="my-6 flex h-3 overflow-hidden rounded-full bg-background"
            aria-hidden
          >
            {data.organizations > 0 &&
              statuses.map(({ name, value, color }) => (
                <span
                  key={name}
                  className={color}
                  style={{ width: (100 * value) / data.organizations + "%" }}
                />
              ))}
          </div>
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
            {statuses.map(({ name, value, color }) => (
              <div
                key={name}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <dt className="flex items-center gap-2.5">
                  <span
                    aria-hidden
                    className={"size-2.5 rounded-full " + color}
                  />
                  {name}
                </dt>
                <dd className="font-semibold tabular-nums">
                  {number.format(value)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="mt-6 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">
            Free includes expired plans and trials. Payment counts exclude
            sandbox transactions.
          </p>
        </Card>
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold tracking-tight">
              Operational alerts
            </h2>
            {attention ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-destructive-soft px-2.5 py-1 text-xs font-medium text-destructive">
                <CircleAlert size={15} aria-hidden />
                Needs review
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-1 text-xs font-medium text-success">
                <CircleCheck size={15} aria-hidden />
                No alerts
              </span>
            )}
          </div>
          <dl className="mt-3 divide-y divide-border">
            {alerts.map(({ name, detail, value }) => (
              <div
                className="flex items-center justify-between gap-3 py-4 text-sm last:pb-0"
                key={name}
              >
                <dt className="font-medium">
                  {name}
                  <span className="mt-1 block text-xs leading-5 font-normal text-muted-foreground sm:text-sm">
                    {detail}
                  </span>
                </dt>
                <dd
                  className={
                    "min-w-8 rounded-lg px-2 py-1 text-center font-semibold tabular-nums " +
                    (value
                      ? "bg-destructive-soft text-destructive"
                      : "bg-background")
                  }
                >
                  {number.format(value)}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}
