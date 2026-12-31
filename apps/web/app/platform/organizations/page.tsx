import {
  billingTier,
  directoryPageSize,
  organizationAccess,
  platformDirectory,
  platformState,
} from "@proctara/contracts";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  ChevronRight,
  Search as SearchIcon,
  SearchX,
} from "lucide-react";
import { notFound } from "next/navigation";
import { Button, buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control } from "@/components/ui/styles";
import { protectedRead } from "@/lib/current-user";
import {
  day,
  AccessBadge,
  accessLabels,
  directoryPath,
  queryString,
  readFilters,
  Status,
  statuses,
  type Search,
} from "./directory";

function Filters({ filters }: { filters: ReturnType<typeof readFilters> }) {
  return (
    <form
      action={directoryPath}
      role="search"
      className="grid grid-cols-2 gap-3 border-b border-border p-4 sm:p-5 lg:grid-cols-[minmax(14rem,1.7fr)_1fr_1fr_1.2fr_1fr_auto] lg:items-end [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-xs [&_label]:font-medium"
    >
      <label className="col-span-2 lg:col-span-1">
        Organization
        <span className="relative">
          <SearchIcon
            aria-hidden
            size={17}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <input
            className={control + " pl-10"}
            name="q"
            type="search"
            maxLength={100}
            defaultValue={filters.q}
            placeholder="Name or organization ID"
          />
        </span>
      </label>
      <label>
        Plan
        <select name="tier" defaultValue={filters.tier} className={control}>
          <option value="all">All plans</option>
          {billingTier.options.map((tier) => (
            <option key={tier} value={tier}>
              {tier.charAt(0).toUpperCase() + tier.slice(1)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Subscription
        <select name="state" defaultValue={filters.state} className={control}>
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
        <select name="access" defaultValue={filters.access} className={control}>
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
        <select name="sort" defaultValue={filters.sort} className={control}>
          <option value="name">Name A–Z</option>
          <option value="newest">Newest first</option>
        </select>
      </label>
      <Button
        type="submit"
        variant="primary"
        className="col-span-2 min-h-11 self-end lg:col-span-1"
      >
        Search
      </Button>
    </form>
  );
}

const columns =
  "md:grid md:grid-cols-[minmax(0,2.5fr)_1fr_1fr_1.1fr_1fr_1rem] md:items-center md:gap-3";
export default async function Organizations({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const filters = readFilters(await searchParams);
  const query = queryString(filters);
  const data = await protectedRead(
    "platform/organizations" + query,
    platformDirectory,
  );
  if (!data) notFound();
  const { items, total } = data;
  const page = Number(filters.page ?? 1);
  const start = (page - 1) * directoryPageSize;
  const url = (n: number) =>
    directoryPath + queryString({ ...filters, page: String(n) });
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Organizations
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Find a workspace to review its subscription and usage.
          </p>
        </div>
        {query && (
          <a
            className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline"
            href={directoryPath}
          >
            Clear filters
          </a>
        )}
      </header>
      <Card className="p-0 sm:p-0">
        <Filters filters={filters} />
        {items.length ? (
          <>
            <div
              className={
                "hidden border-b border-border bg-background px-5 py-3 text-xs font-medium text-muted-foreground " +
                columns
              }
              aria-hidden
            >
              <span>Organization</span>
              <span>Plan</span>
              <span>Subscription</span>
              <span>Access</span>
              <span>Created</span>
            </div>
            <ul
              aria-label="Organization results"
              className="divide-y divide-border"
            >
              {items.map((org) => (
                <li key={org.id}>
                  <a
                    href={directoryPath + "/" + org.id + query}
                    className={
                      "group relative block px-4 py-4 text-sm hover:bg-accent focus-visible:-outline-offset-2 sm:px-5 " +
                      columns
                    }
                  >
                    <div className="flex min-w-0 items-center gap-3 max-md:pr-5">
                      <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-primary lg:flex">
                        <Building2 size={19} aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold wrap-anywhere group-hover:text-primary">
                          {org.name}
                        </p>
                        <p className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground">
                          {org.id}
                        </p>
                      </div>
                    </div>
                    <span className="capitalize max-md:mt-3 max-md:mr-3 max-md:inline-block">
                      <span className="sr-only">Plan </span>
                      {org.tier}
                    </span>
                    <span
                      className={
                        org.state === "free" ? "max-md:hidden" : "max-md:mr-3"
                      }
                    >
                      <Status state={org.state} />
                    </span>
                    <AccessBadge access={org.access} />
                    <span className="text-muted-foreground max-md:mt-2 max-md:block max-md:text-xs">
                      <span className="md:sr-only">Created </span>
                      <time dateTime={org.createdAt}>
                        {day.format(new Date(org.createdAt))}
                      </time>
                    </span>
                    <ChevronRight
                      aria-hidden
                      size={16}
                      className="text-muted-foreground group-hover:text-primary max-md:absolute max-md:top-5 max-md:right-4"
                    />
                  </a>
                </li>
              ))}
            </ul>
            <nav
              aria-label="Result pages"
              className="flex flex-wrap items-center justify-between gap-3 border-t border-border p-4 sm:px-5"
            >
              <p className="text-sm text-muted-foreground">
                {start + 1}–{start + items.length} of{" "}
                {total.toLocaleString("en")}
              </p>
              <div className="flex gap-2">
                {page > 1 && (
                  <a href={url(page - 1)} className={buttonStyles()}>
                    <ArrowLeft aria-hidden size={16} />
                    Previous
                  </a>
                )}
                {start + items.length < total && (
                  <a href={url(page + 1)} className={buttonStyles()}>
                    Next
                    <ArrowRight aria-hidden size={16} />
                  </a>
                )}
              </div>
            </nav>
          </>
        ) : (
          <div className="grid justify-items-center gap-3 px-5 py-14 text-center">
            <SearchX size={28} aria-hidden className="text-muted-foreground" />
            <h2 className="text-lg font-semibold">
              {total
                ? "This page is empty"
                : query
                  ? "No matching organizations"
                  : "No organizations yet"}
            </h2>
            {total > 0 ? (
              <a className={buttonStyles()} href={url(1)}>
                First page
              </a>
            ) : query ? (
              <p className="text-sm text-muted-foreground">
                Try a different name, ID or subscription filter.
              </p>
            ) : null}
          </div>
        )}
      </Card>
    </>
  );
}
