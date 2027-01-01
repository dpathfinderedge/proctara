import { billingTier, usageQuery, usageReport } from "@proctara/contracts";
import { notFound } from "next/navigation";
import type { z } from "zod";
import { names } from "@/components/billing/plans";
import { Button, buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control } from "@/components/ui/styles";
import { protectedRead } from "@/lib/current-user";
import type { Search } from "../organizations/directory";
import { ListHeader, Lookup, query, Results } from "../billing-list";
import { Activity } from "./activity";
import { Organizations } from "./organizations";

const path = "/platform/usage";

function Filters({ filters }: { filters: z.infer<typeof usageQuery> }) {
  return (
    <form
      role="search"
      action={path}
      className="grid grid-cols-2 gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5 lg:grid-cols-[1.5fr_1fr_1fr_1.2fr_auto] lg:items-end [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-xs [&_label]:font-medium"
    >
      <Lookup
        label="Organization"
        value={filters.q}
        placeholder="Name or organization ID"
      />
      <label>
        Current plan
        <select className={control} name="tier" defaultValue={filters.tier}>
          <option value="all">All plans</option>
          {billingTier.options.map((tier) => (
            <option key={tier} value={tier}>
              {names[tier]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Activity period
        <select
          className={control}
          name="days"
          defaultValue={filters.days ?? "30"}
        >
          {usageQuery.shape.days.unwrap().options.map((days) => (
            <option key={days} value={days}>
              Last {days} days
            </option>
          ))}
        </select>
      </label>
      <label className="col-span-full sm:col-span-1">
        Sort organizations
        <select className={control} name="sort" defaultValue={filters.sort}>
          <option value="starts">Most starts</option>
          <option value="storage">Most storage</option>
          <option value="learners">Most learners</option>
          <option value="name">Name A–Z</option>
        </select>
      </label>
      <div className="col-span-full flex items-end gap-2 sm:col-span-1">
        <Button type="submit" variant="primary" className="min-h-11 flex-1">
          Apply
        </Button>
        {Object.keys(filters).length > 0 && (
          <a className={buttonStyles("ghost")} href={path}>
            Reset
          </a>
        )}
      </div>
    </form>
  );
}

type Report = z.infer<typeof usageReport>;
function Snapshot({ current, total }: Pick<Report, "current" | "total">) {
  const fields = [
    ["Instructors", current.instructors],
    ["Learners", current.learners],
    ["Administrators", current.admins],
    ["Assessments", current.assessments],
    ["Question bank items", current.questions],
    ["Cohorts", current.cohorts],
    ["Live attempts", current.concurrentAttempts],
    ["Storage", current.storage],
    ["Proctoring storage", current.evidenceBytes],
  ] as const;
  return (
    <Card>
      <h2 className="font-semibold tracking-tight">Current usage</h2>
      <p className="text-sm text-muted-foreground">
        {total.toLocaleString("en")}{" "}
        {total === 1 ? "organization" : "organizations"} across all pages
      </p>
      <dl className="mt-3 divide-y divide-border text-sm">
        {fields.map(([label, value]) => (
          <div
            key={label}
            className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2"
          >
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-semibold wrap-anywhere tabular-nums">
              {BigInt(value).toLocaleString("en")}
              {typeof value === "string" ? " bytes" : ""}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        Roles count active memberships. Storage includes proctoring files. These
        totals are independent of the activity period.
      </p>
    </Card>
  );
}

export default async function UsagePage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const parsed = usageQuery.safeParse(await searchParams);
  if (!parsed.success) notFound();
  const filters = parsed.data;
  const data = await protectedRead(
    "platform/usage" + query(filters),
    usageReport,
  );
  if (!data) notFound();
  return (
    <>
      <ListHeader
        title="Usage"
        description="Explore exam activity and check current plan limits across organizations."
        asOf={data.asOf}
      />
      <Filters filters={filters} />
      {data.total > 0 && (
        <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.8fr)_minmax(20rem,1fr)]">
          <Activity daily={data.daily} />
          <Snapshot current={data.current} total={data.total} />
        </div>
      )}
      <Card className="p-0 sm:p-0">
        <div className="border-b border-border p-4 sm:p-5">
          <h2 className="font-semibold tracking-tight">
            Usage by organization
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Starts cover the last {data.daily.length} days. Expand a row to
            compare current usage with all six limits.
          </p>
        </div>
        <Results
          path={path}
          filters={filters}
          total={data.total}
          count={data.items.length}
          empty="No organizations yet"
        >
          <Organizations items={data.items} days={data.daily.length} />
        </Results>
      </Card>
    </>
  );
}
