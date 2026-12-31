import {
  formatBillingAmount,
  platformSubscriptions,
  subscriptionHistoryQuery,
} from "@proctara/contracts";
import { ArrowLeft, ArrowRight, History, Layers3 } from "lucide-react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { names, features } from "@/components/billing/plans";
import { Card } from "@/components/ui/card";
import { protectedRead } from "@/lib/current-user";
import {
  AccessBadge,
  directoryPath,
  readFilters,
  queryString,
  Status,
  type Search,
} from "../../directory";
import { resources, Usage } from "../../usage";
import { EnterpriseControls } from "./enterprise-controls";

type Data = z.infer<typeof platformSubscriptions>;
type Entry = Data["history"][number];
const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
function time(value: string) {
  return <time dateTime={value}>{timestamp.format(new Date(value))} UTC</time>;
}
function Price({ terms }: { terms: Pick<Entry, "price" | "state"> }) {
  const { price, state } = terms;
  if (price)
    return (
      <>
        {formatBillingAmount(price)} ·{" "}
        {price.cadence === "monthly" ? "Monthly" : "Annual"}
      </>
    );
  if (state === "manual") return <>Manual agreement</>;
  if (state === "trial") return <>No trial charge</>;
  if (state === "expired" || state === "free") return <>No subscription fee</>;
  return <>Price unavailable</>;
}
function PlanTitle({ terms }: { terms: Pick<Entry, "tier" | "state"> }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-semibold">{names[terms.tier]}</span>
      {terms.state === "expired" ? (
        <span className="text-xs text-muted-foreground">
          Previous term expired
        </span>
      ) : (
        terms.state !== "free" && <Status state={terms.state} />
      )}
    </div>
  );
}
function Benefits({ plan }: { plan: NonNullable<Entry["privateTerms"]> }) {
  const included = features
    .filter(([, has]) => has(plan))
    .map(([label]) => label);
  return (
    <p className="text-sm leading-6 text-muted-foreground">
      {included.length ? included.join(" · ") : "Core assessment tools"}
    </p>
  );
}
function Revision({ entry }: { entry: Entry }) {
  const plan = entry.privateTerms;
  return (
    <li className="grid min-w-0 gap-2 py-5 text-sm md:grid-cols-[1fr_1.25fr_1fr] md:gap-x-5">
      <div>
        <PlanTitle terms={entry} />
        <p className="mt-1 text-xs text-muted-foreground">
          {entry.baseline ? "Opening record" : "Revision " + entry.revision}
        </p>
      </div>
      <div>
        <Price terms={entry} />
        {entry.periodEnd && (
          <p className="mt-1 text-xs text-muted-foreground">
            Term end · {time(entry.periodEnd)}
          </p>
        )}
      </div>
      <div className="text-muted-foreground md:text-right">
        {time(entry.recordedAt)}
      </div>
      {plan?.limits && (
        <details className="rounded-xl bg-background px-4 py-3 md:col-span-3">
          <summary className="cursor-pointer font-medium text-primary">
            Recorded limits
          </summary>
          <dl className="my-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {resources.map(([key, label]) => {
              const value = plan.limits?.[key];
              return (
                <div key={key}>
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="mt-1 font-medium wrap-anywhere tabular-nums">
                    {value == null
                      ? "No limit"
                      : BigInt(value).toLocaleString("en")}
                  </dd>
                </div>
              );
            })}
          </dl>
          <Benefits plan={plan} />
        </details>
      )}
    </li>
  );
}

export default async function SubscriptionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  const [route, { before, ...rest }] = await Promise.all([
    params,
    searchParams,
  ]);
  const filters = readFilters(rest);
  const id = z.uuid().safeParse(route.id);
  const cursor = subscriptionHistoryQuery.safeParse({ before });
  if (!id.success || !cursor.success) notFound();
  const data = await protectedRead(
    "platform/organizations/" +
      id.data +
      "/subscriptions" +
      (cursor.data.before ? "?before=" + cursor.data.before : ""),
    platformSubscriptions,
  );
  if (!data) notFound();
  const { current, usage, history, next } = data;
  const profile = directoryPath + "/" + data.id;
  const path = profile + "/subscriptions";
  const suffix = queryString(filters);
  const older = new URLSearchParams(suffix);
  if (next) older.set("before", next);
  return (
    <>
      <header>
        <a
          href={profile + suffix}
          className="mb-3 inline-flex min-h-9 items-center gap-2 text-sm font-medium text-primary hover:underline"
        >
          <ArrowLeft size={16} aria-hidden />
          Back to organization
        </a>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          Subscription and history
        </h1>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <span className="font-medium wrap-anywhere">{data.name}</span>
          <AccessBadge access={data.access} />
        </div>
        <p className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground">
          {data.id}
        </p>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[2fr_3fr]">
        <Card className="min-w-0 space-y-5">
          <h2 className="flex items-center gap-2 font-semibold">
            <Layers3 size={18} aria-hidden className="text-primary" />
            Current plan
          </h2>
          <div className="space-y-2">
            <div className="text-2xl tracking-tight">
              <PlanTitle terms={current} />
            </div>
            <p className="text-sm font-medium">
              <Price terms={current} />
            </p>
            {current.periodEnd && (
              <p className="text-sm text-muted-foreground">
                Term end · {time(current.periodEnd)}
              </p>
            )}
            <Benefits plan={current} />
          </div>
          <EnterpriseControls
            review={data.review}
            current={current}
            usage={usage}
            latest={before ? path + suffix : null}
          />
        </Card>
        <Usage org={{ usage, limits: current.limits }} />
      </div>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <History size={19} aria-hidden className="text-primary" />
            Subscription history
          </h2>
          <span className="text-xs text-muted-foreground">
            Updated {time(data.asOf)}
          </span>
        </div>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Recorded terms, newest first. Private agreements include the limits in
          effect at the time.
        </p>
        {history.length ? (
          <ol className="mt-3 divide-y divide-border">
            {history.map((entry) => (
              <Revision key={entry.revision} entry={entry} />
            ))}
          </ol>
        ) : (
          <p className="py-5 text-sm">No earlier changes to show.</p>
        )}
        {(before || next) && (
          <nav
            aria-label="Subscription history"
            className="flex flex-wrap items-center gap-4 border-t border-border pt-4 text-sm font-semibold text-primary"
          >
            {before && (
              <a
                href={path + suffix}
                className="inline-flex min-h-9 items-center gap-2 hover:underline"
              >
                <ArrowLeft size={16} aria-hidden />
                Latest changes
              </a>
            )}
            {next && (
              <a
                href={path + "?" + older}
                className="ml-auto inline-flex min-h-9 items-center gap-2 hover:underline"
              >
                Older changes
                <ArrowRight size={16} aria-hidden />
              </a>
            )}
          </nav>
        )}
      </Card>
    </>
  );
}
