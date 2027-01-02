import {
  auditActivities,
  auditArea,
  platformAuditLog,
  platformAuditQuery,
} from "@proctara/contracts";
import { ArrowDown, ArrowUp, RefreshCw, SearchX, X } from "lucide-react";
import { notFound } from "next/navigation";
import { Button, buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control } from "@/components/ui/styles";
import { protectedRead } from "@/lib/current-user";
import { ListHeader, Lookup, query } from "../billing-list";
import { DateRange } from "./date-range";
import type { Search } from "../organizations/directory";
import { actions, areas, EventRow, type Filters, path } from "./event-row";

function SearchLog({ filters }: { filters: Filters }) {
  return (
    <form
      action={path}
      role="search"
      className="grid min-w-0 grid-cols-2 items-end gap-3 border-b border-border p-4 sm:p-5 lg:grid-cols-[1fr_1fr_10rem_10rem_auto] [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-xs [&_label]:font-medium"
    >
      <Lookup
        label="Organization"
        value={filters.q}
        placeholder="Name or organization ID"
      />
      <label className="col-span-full lg:col-span-1">
        Activity
        <select
          name="activity"
          className={control}
          defaultValue={filters.activity ?? "all"}
        >
          <option value="all">All activity</option>
          {auditArea.options.map((area) => (
            <optgroup label={areas[area]} key={area}>
              <option value={area}>
                All {areas[area].toLowerCase()} events
              </option>
              {auditActivities[area].map((action) => (
                <option value={action} key={action}>
                  {actions[action]}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <DateRange start={filters.from} to={filters.to} />
      <Button
        className="col-span-full min-h-11 lg:col-span-1"
        variant="primary"
        type="submit"
      >
        Apply filters
      </Button>
      {filters.operator && (
        <>
          <input type="hidden" name="operator" value={filters.operator} />
          <a
            href={
              path +
              query({ ...filters, operator: undefined, before: undefined })
            }
            className="col-span-full inline-flex min-h-10 w-fit max-w-full items-center gap-2 rounded-lg bg-accent px-3 text-xs font-medium text-primary hover:underline"
          >
            <span className="wrap-anywhere">
              Remove operator filter · {filters.operator}
            </span>
            <X size={14} aria-hidden className="shrink-0" />
          </a>
        </>
      )}
    </form>
  );
}

export default async function AuditLogs({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const search = await searchParams;
  const parsed = platformAuditQuery.safeParse(search);
  if (!parsed.success) notFound();
  const filters = parsed.data;
  const data = await protectedRead(
    "platform/audit" + query(filters),
    platformAuditLog,
  );
  if (!data) notFound();
  const current = { ...filters, before: undefined };
  const filtered =
    filters.q ||
    filters.operator ||
    filters.from ||
    filters.to ||
    (filters.activity && filters.activity !== "all");
  return (
    <>
      <ListHeader
        title="Audit logs"
        description="Review platform access, security actions, billing changes and support checks. Each visit is logged."
        asOf={data.asOf}
      />
      <Card className="min-w-0 p-0 sm:p-0">
        <SearchLog filters={filters} />
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background/60 px-4 py-1 sm:px-6">
          <span className="text-xs font-medium text-muted-foreground">
            {filters.before ? "Earlier events" : "Newest first"} ·{" "}
            {data.items.length} {data.items.length === 1 ? "event" : "events"}{" "}
            shown
          </span>
          <div className="flex flex-wrap gap-x-4 text-sm font-medium text-primary [&_a]:inline-flex [&_a]:min-h-10 [&_a]:items-center [&_a]:gap-1.5 [&_a:hover]:underline">
            {filtered && <a href={path}>Clear filters</a>}
            <a href={path + query(current)}>
              {filters.before ? (
                <ArrowUp size={15} aria-hidden />
              ) : (
                <RefreshCw size={15} aria-hidden />
              )}
              {filters.before ? "Latest events" : "Refresh"}
            </a>
          </div>
        </div>
        {data.items.length ? (
          <ol
            aria-label="Platform audit events"
            className="divide-y divide-border"
          >
            {data.items.map((entry) => (
              <EventRow key={entry.id} entry={entry} filters={filters} />
            ))}
          </ol>
        ) : (
          <div className="grid justify-items-center gap-2 px-4 py-12 text-center">
            <SearchX size={24} className="text-muted-foreground" aria-hidden />
            <h2 className="font-semibold">
              {filtered ? "No matching events" : "No audit events yet"}
            </h2>
            <p className="text-sm text-muted-foreground">
              {filtered
                ? "Try another activity, organization or date range."
                : "Platform events will appear here as they are recorded."}
            </p>
          </div>
        )}
        {data.next && (
          <nav
            aria-label="Event pages"
            className="flex justify-center border-t border-border p-4"
          >
            <a
              className={buttonStyles("secondary")}
              href={path + query({ ...filters, before: data.next })}
            >
              Older events <ArrowDown size={16} aria-hidden />
            </a>
          </nav>
        )}
      </Card>
    </>
  );
}
