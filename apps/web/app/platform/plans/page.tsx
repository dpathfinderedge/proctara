import {
  catalogPricePageSize,
  catalogQuery,
  formatBillingAmount,
  platformPlans,
  type planReview,
} from "@proctara/contracts";
import { notFound } from "next/navigation";
import type { z } from "zod";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Gauge,
  History,
  Layers3,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { buttonStyles } from "@/components/ui/button";
import { names } from "@/components/billing/plans";
import { protectedRead } from "@/lib/current-user";
import type { Search } from "../organizations/directory";
import { resources } from "../organizations/usage";
import { ListHeader, query, time } from "../billing-list";
import { display } from "../limit-fields";
import { Changes, Features } from "./terms";
import { PlanEditor } from "./plan-editor";

type Data = z.infer<typeof platformPlans>;
type Plan = z.infer<typeof planReview>;
function link(tier: Plan["tier"], page = 1) {
  return "/platform/plans" + query({ tier, page: String(page) });
}
function PriceHistory({
  plan,
  data,
  page,
}: {
  plan: Plan;
  data: Data;
  page: number;
}) {
  const totalPages = Math.ceil(data.priceCount / catalogPricePageSize);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold tracking-tight">Price history</h2>
        <span className="text-xs text-muted-foreground">
          {data.priceCount} {data.priceCount === 1 ? "record" : "records"}
        </span>
      </div>
      {plan.proposed && (
        <p className="mt-2 text-sm text-muted-foreground">
          These prices are unpublished. Existing subscriptions keep their agreed
          price.
        </p>
      )}
      {data.prices.length ? (
        <ol className="mt-3 divide-y divide-border">
          {data.prices.map((price) => {
            const scheduled = price.effectiveAt > data.asOf;
            const latest = plan.prices.some(
              (p) =>
                p.cadence === price.cadence &&
                p.effectiveAt === price.effectiveAt,
            );
            return (
              <li
                key={price.cadence + price.effectiveAt}
                className="grid gap-2 py-3 text-sm sm:grid-cols-[1.1fr_1fr_1.3fr_auto] sm:items-center"
              >
                <span className="font-semibold wrap-anywhere tabular-nums">
                  {formatBillingAmount(price)}
                </span>
                <span className="capitalize">{price.cadence}</span>
                <span className="text-xs text-muted-foreground">
                  {time(price.effectiveAt)}
                </span>
                <span className="text-xs font-medium">
                  {scheduled
                    ? "Scheduled"
                    : latest
                      ? plan.proposed
                        ? "Latest proposal"
                        : "Current"
                      : "Previous"}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="mt-4 rounded-xl bg-background px-4 py-3 text-sm text-muted-foreground">
          {page > 1
            ? "No older price records on this page."
            : plan.tier === "free"
              ? "Free is permanent and requires no payment."
              : plan.tier === "enterprise"
                ? "Enterprise pricing is agreed with each organization."
                : "No price revisions recorded."}
        </p>
      )}
      {(page > 1 || totalPages > 1) && (
        <nav
          aria-label="Price history pages"
          className="mt-3 flex flex-wrap justify-end gap-2"
        >
          {page > 1 && (
            <a
              href={link(
                plan.tier,
                Math.min(page - 1, Math.max(totalPages, 1)),
              )}
              className={buttonStyles("secondary")}
            >
              <ArrowLeft size={14} aria-hidden />
              Newer prices
            </a>
          )}
          {page < totalPages && (
            <a
              href={link(plan.tier, page + 1)}
              className={buttonStyles("secondary")}
            >
              Older prices
              <ArrowRight size={14} aria-hidden />
            </a>
          )}
        </nav>
      )}
    </Card>
  );
}

function Revisions({ items }: { items: Data["revisions"] }) {
  return (
    <Card>
      <h2 className="flex items-center gap-2 font-semibold tracking-tight">
        <History size={17} className="text-primary" aria-hidden />
        Recent plan changes
      </h2>
      {items.length ? (
        <div className="mt-3 divide-y divide-border">
          {items.map((item) => (
            <details key={item.revision} className="group py-2">
              <summary className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 font-medium wrap-anywhere">
                  {item.reason}
                  <span className="mt-1 block text-xs font-normal text-muted-foreground">
                    Revision {item.revision} · {time(item.createdAt)} ·{" "}
                    {item.workspaces}{" "}
                    {item.workspaces === 1 ? "workspace" : "workspaces"}
                  </span>
                </span>
                <ChevronDown
                  size={16}
                  className="shrink-0 group-open:rotate-180"
                  aria-hidden
                />
              </summary>
              <div className="mt-3">
                <Changes
                  previous={item.previous}
                  revised={item.revised}
                  price={item.price}
                />
              </div>
            </details>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          No operator edits recorded for this plan.
        </p>
      )}
    </Card>
  );
}

export default async function Plans({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const parsed = catalogQuery.safeParse(await searchParams);
  if (!parsed.success) notFound();
  const data = await protectedRead(
    "platform/plans" + query(parsed.data),
    platformPlans,
  );
  if (!data) notFound();
  const selected = data.plans.find(
    (p) => p.tier === (parsed.data.tier ?? "free"),
  );
  if (!selected) notFound();
  const { terms, tier } = selected;
  return (
    <>
      <ListHeader
        title="Plans"
        description="Manage shared features and limits. Review price revisions and recent edits."
        asOf={data.asOf}
      />
      <nav
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
        aria-label="Plan catalog"
      >
        {data.plans.map((p) => (
          <a
            key={p.tier}
            href={link(p.tier)}
            aria-current={tier === p.tier ? "page" : undefined}
            className="grid content-start gap-2 rounded-xl border border-border bg-card p-4 hover:border-primary/60 aria-[current]:border-primary aria-[current]:bg-accent aria-[current]:ring-1 aria-[current]:ring-primary"
          >
            <span className="font-semibold tracking-tight">
              {names[p.tier]}
            </span>
            <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span
                className={
                  "size-1.5 rounded-full " +
                  (p.proposed ? "bg-muted-foreground" : "bg-success")
                }
                aria-hidden
              />
              {p.proposed
                ? "Unpublished"
                : p.workspaces.toLocaleString("en") +
                  (p.workspaces === 1 ? " workspace" : " workspaces")}
            </span>
          </a>
        ))}
      </nav>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">
            {names[tier]} {selected.proposed ? "proposal" : "plan"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {selected.proposed
              ? "Unavailable for assignment. Editing this proposal keeps it unpublished."
              : `${selected.workspaces.toLocaleString("en")} workspaces · ${selected.liveAttempts.toLocaleString("en")} exams in progress`}
          </p>
        </div>
        <PlanEditor key={tier} review={selected} />
      </div>
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <Card>
          <h3 className="flex items-center gap-2 font-semibold">
            <Layers3 className="text-primary" size={17} aria-hidden />
            Features
          </h3>
          <Features terms={terms} />
          <p className="mt-3 text-xs leading-5 text-muted-foreground">
            All plans include assessment creation, timed exams, grading and
            learner results.
          </p>
        </Card>
        <Card>
          <h3 className="flex items-center gap-2 font-semibold">
            <Gauge className="text-primary" size={17} aria-hidden />
            Usage limits
          </h3>
          <dl className="mt-3 divide-y divide-border">
            {resources.map(([key, label]) => (
              <div
                key={key}
                className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-sm"
              >
                <dt>{label}</dt>
                <dd className="font-semibold wrap-anywhere tabular-nums">
                  {display(terms.limits[key])}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
      <PriceHistory
        plan={selected}
        data={data}
        page={Number(parsed.data.page ?? 1)}
      />
      <Revisions items={data.revisions} />
    </>
  );
}
