import type { ReactNode } from "react";
import { directoryPageSize } from "@proctara/contracts";
import { ArrowLeft, ArrowRight, Search, SearchX } from "lucide-react";
import { buttonStyles } from "@/components/ui/button";
import { control } from "@/components/ui/styles";
import { directoryPath } from "./organizations/directory";

type Filters = Record<string, string | undefined>;
export function query(filters: Filters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && !(key === "page" && value === "1")) params.set(key, value);
  }
  return params.size ? "?" + params : "";
}
const stamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
export function time(value: string) {
  return <time dateTime={value}>{stamp.format(new Date(value))} UTC</time>;
}

export function ListHeader({
  title,
  description,
  asOf,
}: {
  title: string;
  description: string;
  asOf: string;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {title}
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>
      </div>
      <p className="text-xs text-muted-foreground">Updated {time(asOf)}</p>
    </header>
  );
}

export function Lookup({
  label,
  value,
  placeholder,
}: {
  label: string;
  value: string | undefined;
  placeholder: string;
}) {
  return (
    <label className="col-span-full lg:col-span-1">
      {label}
      <span className="relative">
        <Search
          aria-hidden
          size={17}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
        />
        <input
          className={control + " pl-10"}
          type="search"
          name="q"
          defaultValue={value}
          maxLength={100}
          placeholder={placeholder}
        />
      </span>
    </label>
  );
}

export function Workspace({ id, name }: { id: string; name: string }) {
  return (
    <a
      href={directoryPath + "/" + id + "/subscriptions"}
      className="group inline-grid min-w-0 gap-1.5 rounded-sm"
    >
      <span className="font-semibold wrap-anywhere group-hover:text-primary group-hover:underline">
        {name}
      </span>
      <span className="font-mono text-xs wrap-anywhere text-muted-foreground">
        {id}
      </span>
    </a>
  );
}

export function Results({
  path,
  filters,
  total,
  count,
  empty,
  children,
}: {
  path: string;
  filters: Filters;
  total: number;
  count: number;
  empty: string;
  children: ReactNode;
}) {
  const page = Number(filters.page ?? 1);
  const start = (page - 1) * directoryPageSize;
  const base = filters.source ? { source: filters.source } : {};
  const clear = path + query(base);
  const filtered = Object.entries(filters).some(
    ([key, value]) =>
      key !== "source" &&
      value &&
      value !== "all" &&
      value !== "ending" &&
      !(key === "page" && value === "1"),
  );
  return (
    <>
      {count > 0 ? (
        children
      ) : (
        <div className="grid justify-items-center gap-3 px-5 py-12 text-center">
          <SearchX aria-hidden className="text-muted-foreground" />
          <h2 className="font-semibold">
            {page > 1
              ? "No results on this page"
              : filtered
                ? "No matching records"
                : empty}
          </h2>
          {filtered && (
            <a className={buttonStyles()} href={clear}>
              Clear filters
            </a>
          )}
        </div>
      )}
      {count > 0 && (
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span className="tabular-nums">
              {start + 1}–{start + count} of {total.toLocaleString("en")}
            </span>
            {filtered && (
              <a
                className="inline-flex min-h-10 items-center font-medium text-primary hover:underline"
                href={clear}
              >
                Clear filters
              </a>
            )}
          </div>
          {total > directoryPageSize && (
            <nav aria-label="Result pages" className="flex gap-2">
              {page > 1 && (
                <a
                  className={buttonStyles("secondary")}
                  href={path + query({ ...filters, page: String(page - 1) })}
                >
                  <ArrowLeft size={15} aria-hidden />
                  Previous
                </a>
              )}
              {start + count < total && (
                <a
                  className={buttonStyles("secondary")}
                  href={path + query({ ...filters, page: String(page + 1) })}
                >
                  Next
                  <ArrowRight size={15} aria-hidden />
                </a>
              )}
            </nav>
          )}
        </footer>
      )}
    </>
  );
}
