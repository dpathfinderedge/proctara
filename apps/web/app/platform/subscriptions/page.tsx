import {
  billingTier,
  formatBillingAmount,
  organizationAccess,
  platformSubscriptionList,
  platformState,
  subscriptionListQuery,
} from "@proctara/contracts";
import { notFound } from "next/navigation";
import type { z } from "zod";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control } from "@/components/ui/styles";
import { names } from "@/components/billing/plans";
import { protectedRead } from "@/lib/current-user";
import {
  AccessBadge,
  accessLabels,
  Status,
  statuses,
  type Search,
} from "../organizations/directory";
import {
  ListHeader,
  Lookup,
  query,
  Results,
  time,
  Workspace,
} from "../billing-list";

const path = "/platform/subscriptions";
type Item = z.infer<typeof platformSubscriptionList>["items"][number];

function Filters({
  filters,
}: {
  filters: z.infer<typeof subscriptionListQuery>;
}) {
  return (
    <form
      action={path}
      role="search"
      className="grid grid-cols-2 gap-3 border-b border-border p-4 sm:p-5 lg:grid-cols-[1.6fr_1fr_1fr_1fr_1fr_auto] lg:items-end [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-xs [&_label]:font-medium"
    >
      <Lookup
        label="Organization"
        value={filters.q}
        placeholder="Name or organization ID"
      />
      <label>
        Plan
        <select name="tier" className={control} defaultValue={filters.tier}>
          <option value="all">All plans</option>
          {billingTier.options.map((tier) => (
            <option key={tier} value={tier}>
              {names[tier]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Subscription
        <select name="state" className={control} defaultValue={filters.state}>
          <option value="all">All statuses</option>
          {platformState.options.map((state) => (
            <option key={state} value={state}>
              {statuses[state]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Access
        <select name="access" className={control} defaultValue={filters.access}>
          <option value="all">All access</option>
          {organizationAccess.options.map((access) => (
            <option key={access} value={access}>
              {access === "emergency" ? "Emergency" : accessLabels[access]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Sort by
        <select className={control} name="sort" defaultValue={filters.sort}>
          <option value="ending">Ending first</option>
          <option value="name">Name A–Z</option>
        </select>
      </label>
      <Button
        type="submit"
        variant="primary"
        className="col-span-full min-h-11 lg:col-span-1"
      >
        Search
      </Button>
    </form>
  );
}

const columns =
  "md:grid-cols-[1.45fr_1fr_0.85fr_1.1fr_auto] md:items-center md:gap-4";
function Subscription({ item }: { item: Item }) {
  const { price } = item;
  return (
    <li
      className={
        "grid min-w-0 grid-cols-2 gap-4 px-4 py-5 text-sm sm:px-5 " + columns
      }
    >
      <div className="col-span-full grid min-w-0 justify-items-start gap-2 md:col-span-1">
        <Workspace id={item.id} name={item.name} />
        {item.access !== "active" && <AccessBadge access={item.access} />}
      </div>
      <div className="min-w-0 space-y-1">
        <p className="font-medium">{names[item.tier]}</p>
        <p className="text-xs leading-5 wrap-anywhere text-muted-foreground">
          {price
            ? formatBillingAmount(price) + " · " + price.cadence
            : item.state === "free"
              ? "No fee"
              : item.state === "trial"
                ? "No trial charge"
                : item.state === "manual"
                  ? "Manual terms"
                  : "Price unavailable"}
        </p>
      </div>
      <div className="justify-self-end md:justify-self-start">
        <Status state={item.state} />
      </div>
      <div className="text-xs leading-5 text-muted-foreground">
        <span className="block font-medium md:sr-only">Term end </span>
        {item.periodEnd ? time(item.periodEnd) : "No end date"}
      </div>
      <a
        href={"/platform/payments?q=" + item.id}
        className="inline-flex min-h-10 items-center justify-end gap-1 font-medium text-primary hover:underline"
      >
        Payments<span className="sr-only"> for {item.name}</span>
        <ArrowUpRight aria-hidden size={15} />
      </a>
    </li>
  );
}

export default async function SubscriptionList({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const parsed = subscriptionListQuery.safeParse(await searchParams);
  if (!parsed.success) notFound();
  const filters = parsed.data;
  const data = await protectedRead(
    "platform/subscriptions" + query(filters),
    platformSubscriptionList,
  );
  if (!data) notFound();
  return (
    <>
      <ListHeader
        title="Subscriptions"
        description="Select an organization to review its history or manage Enterprise terms."
        asOf={data.asOf}
      />
      <Card className="p-0 sm:p-0">
        <Filters filters={filters} />
        <Results
          path={path}
          filters={filters}
          count={data.items.length}
          total={data.total}
          empty="No subscriptions yet"
        >
          <div
            aria-hidden
            className={
              "hidden border-b border-border bg-background px-5 py-3 text-xs font-medium text-muted-foreground md:grid " +
              columns
            }
          >
            <span>Organization</span>
            <span>Plan and price</span>
            <span>Status</span>
            <span>Term end</span>
            <span className="w-24 text-right">Payments</span>
          </div>
          <ul
            aria-label="Subscription results"
            className="divide-y divide-border"
          >
            {data.items.map((item) => (
              <Subscription key={item.id} item={item} />
            ))}
          </ul>
        </Results>
      </Card>
      <p className="text-xs leading-5 text-muted-foreground">
        Expired terms appear under Free. Suspension affects workspace access
        independently of the plan.
      </p>
    </>
  );
}
