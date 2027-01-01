import { directoryQuery, supportOverview } from "@proctara/contracts";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { z } from "zod";
import {
  ArrowLeft,
  ArrowUpRight,
  Clock3,
  Files,
  Landmark,
  RefreshCw,
  ShieldCheck,
  FlaskConical,
  type LucideIcon,
} from "lucide-react";
import { names } from "@/components/billing/plans";
import { buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { protectedRead } from "@/lib/current-user";
import {
  AccessBadge,
  directoryPath,
  statuses,
  type Search,
} from "../../organizations/directory";
import { time, query } from "../../billing-list";
import { RecordLookup } from "./record-lookup";

type Support = z.infer<typeof supportOverview>;
function Panel({
  title,
  icon: Icon,
  rows,
  children,
}: {
  title: string;
  icon: LucideIcon;
  rows: [string, ReactNode][];
  children?: ReactNode;
}) {
  return (
    <Card>
      <h2 className="flex items-center gap-2 font-semibold tracking-tight">
        <Icon size={17} aria-hidden className="text-primary" />
        {title}
      </h2>
      <dl className="mt-3 divide-y divide-border text-sm">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">
              {typeof value === "number" ? value.toLocaleString("en") : value}
            </dd>
          </div>
        ))}
      </dl>
      {children}
    </Card>
  );
}
function Related({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-primary hover:underline"
    >
      {children}
      <ArrowUpRight size={15} aria-hidden />
    </a>
  );
}

function Processing({ data }: { data: Support }) {
  const profile = directoryPath + "/" + data.id;
  return (
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
      <div className="grid min-w-0 gap-5">
        <Panel
          title="Exam processing"
          icon={Clock3}
          rows={[
            ["Live attempts", data.live],
            ["Awaiting finalization", data.finalizationDue],
            ["Automatic grading due", data.gradingDue],
            ["Submission receipts due", data.receiptsDue],
            ["Assignment messages due", data.messagesDue],
          ]}
        >
          {data.oldestDeadline && (
            <p className="my-2 rounded-lg bg-background p-3 text-sm">
              Oldest unprocessed deadline · {time(data.oldestDeadline)}
            </p>
          )}
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            A worker may already be handling a due item. Refresh to check for
            changes. Delivery is unconfirmed.
          </p>
          <Related href={"/platform/usage?q=" + data.id}>
            View activity and quotas
          </Related>
        </Panel>
        <Panel
          title="Report exports"
          icon={Files}
          rows={[
            ["Queued or processing", data.exportsPending],
            ["Failed", data.exportsFailed],
          ]}
        >
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            Only unexpired exports count. Check the export ID above to see its
            status and any scheduled retry.
          </p>
        </Panel>
      </div>
      <div className="grid min-w-0 gap-5">
        <Panel
          title="Workspace access"
          icon={ShieldCheck}
          rows={[
            ["Current plan", names[data.tier]],
            ["Subscription", statuses[data.state]],
            [
              "Access until",
              data.periodEnd ? time(data.periodEnd) : "No end date",
            ],
            ["Open invitations", data.invitations],
          ]}
        >
          {data.expiryDueSince && (
            <p className="my-2 rounded-lg bg-background p-3 text-sm">
              The previous term ended {time(data.expiryDueSince)}. Free limits
              already apply while reconciliation is pending.
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-x-5">
            <Related href={profile}>Organization details</Related>
            <Related href={profile + "/subscriptions"}>
              Subscription history
            </Related>
          </div>
        </Panel>
        <Panel
          title="Billing reconciliation"
          icon={Landmark}
          rows={[
            ["Settled payments", data.settled],
            [
              "Last payment",
              data.latestPayment ? time(data.latestPayment) : "None recorded",
            ],
            ["Subscription notice batches due", data.noticeBatchesDue],
          ]}
        >
          <Related href={"/platform/payments?q=" + data.id}>
            Review payments
          </Related>
        </Panel>
        {data.sandbox && (
          <Panel
            title="Test billing"
            icon={FlaskConical}
            rows={[
              ["Checkouts for review", data.sandbox.checkoutReviews],
              ["Renewals needing attention", data.sandbox.renewalReviews],
              ["Invoices to verify", data.sandbox.invoiceReviews],
              [
                data.sandbox.nextCheck && data.sandbox.nextCheck <= data.asOf
                  ? "Check due since"
                  : "Next scheduled check",
                data.sandbox.nextCheck
                  ? time(data.sandbox.nextCheck)
                  : "None scheduled",
              ],
            ]}
          >
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              Sandbox activity is separate from settled payments and workspace
              access.
            </p>
            <div className="flex flex-wrap gap-x-5">
              <Related
                href={"/platform/payments?source=checkouts&q=" + data.id}
              >
                Test checkouts
              </Related>
              <Related href={"/platform/payments?source=invoices&q=" + data.id}>
                Test invoices
              </Related>
            </div>
          </Panel>
        )}
      </div>
    </div>
  );
}

export default async function Investigation({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  const [route, search] = await Promise.all([params, searchParams]);
  const id = z.uuid().safeParse(route.id);
  const filters = directoryQuery
    .pick({ q: true, page: true })
    .safeParse(search);
  if (!id.success || !filters.success) notFound();
  const data = await protectedRead(
    "platform/organizations/" + id.data + "/support",
    supportOverview,
  );
  if (!data || data.id !== id.data.toLowerCase()) notFound();
  const suffix = query(filters.data);
  return (
    <>
      <header>
        <a
          href={"/platform/support" + suffix}
          className="inline-flex min-h-9 items-center gap-2 text-sm font-medium text-primary hover:underline"
        >
          <ArrowLeft size={16} aria-hidden />
          Back to support
        </a>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="grid min-w-0 gap-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="min-w-0 text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">
                {data.name}
              </h1>
              <AccessBadge access={data.access} />
            </div>
            <span className="font-mono text-xs wrap-anywhere text-muted-foreground">
              {data.id}
            </span>
          </div>
          <a
            className={buttonStyles("secondary")}
            href={"/platform/support/" + data.id + suffix}
          >
            <RefreshCw size={15} aria-hidden />
            Refresh status
          </a>
        </div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">
          Read-only support · Access logged · Updated {time(data.asOf)}
        </p>
      </header>
      <RecordLookup id={data.id} key={data.id} />
      <Processing data={data} />
    </>
  );
}
