"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  performanceReport,
  reportQuery,
  reportGroup,
} from "@proctara/contracts";
import { ChevronLeft, ChevronRight, RefreshCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { pageStack, control, toolsRow } from "@/components/ui/styles";
import { apiRequest } from "@/lib/identity";
import { ExportPanel } from "./export-panel";
import { Summary } from "./summary";
import { QuestionTable } from "./question-table";
import { ComparisonTable, headings, type Group } from "./comparison-table";

type Scope = { organizationId: string; userId: string; admin: boolean };
type Selection = { id: string; label: string };
type Filters = {
  version?: Selection;
  cohort?: Selection;
  from?: string;
  to?: string;
};
type Dates = { from: string; to: string };
export function PerformancePanel(props: Scope) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <Report {...props} />
    </QueryClientProvider>
  );
}
function Report({ organizationId, userId, admin }: Scope) {
  const [group, compare] = useState<Group>("assessment");
  const [filters, setFilters] = useState<Filters>({});
  const [page, go] = useState(1);
  const [q, search] = useState("");
  const dates = useForm<Dates>({ defaultValues: { from: "", to: "" } });
  const lookup = useForm<{ text: string }>({ defaultValues: { text: "" } });
  function resetRows() {
    go(1);
    search("");
    lookup.reset();
  }
  function filter(next: Filters) {
    resetRows();
    setFilters(next);
  }
  const params = new URLSearchParams({ group, page: String(page) });
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.version) params.set("versionId", filters.version.id);
  if (filters.cohort) params.set("cohortId", filters.cohort.id);
  if (q) params.set("q", q);
  const query = useQuery({
    queryKey: ["performance", organizationId, userId, admin, params.toString()],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      performanceReport.parse(
        await apiRequest(
          "identity/organization/performance?" + params,
          "GET",
          undefined,
          organizationId,
          signal,
        ),
      ),
  });
  const report = query.data;
  function choose(row: Selection) {
    const selected = { id: row.id, label: row.label };
    if (group === "cohort") {
      filter({ ...filters, cohort: selected });
      compare("assessment");
    } else if (group === "assessment") {
      filter({ ...filters, version: selected });
      compare("question");
    }
  }
  function apply({ from, to }: Dates) {
    const value = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
    if (!reportQuery.safeParse(value).success) {
      dates.setError("to", {
        message:
          "Choose a valid date range with the end on or after the start.",
      });
      return;
    }
    const next = { ...filters };
    delete next.from;
    delete next.to;
    filter({ ...next, ...value });
  }
  return (
    <div className={pageStack}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>Results &amp; analytics</h1>
          <p className="mt-1 text-sm">
            {admin
              ? "Organization-wide performance"
              : "Performance across your assignments"}{" "}
            · Started assignments only
          </p>
        </div>
        <Button disabled={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw size={15} />
          Refresh report
        </Button>
      </div>
      <div className="grid gap-3">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={dates.handleSubmit(apply)}
        >
          <label className="grid min-w-0 grow basis-42 gap-1 text-xs font-medium sm:max-w-52">
            Start date from
            <input
              type="date"
              className={control}
              {...dates.register("from")}
            />
          </label>
          <label className="grid min-w-0 grow basis-42 gap-1 text-xs font-medium sm:max-w-52">
            Through
            <input type="date" className={control} {...dates.register("to")} />
          </label>
          <div className={toolsRow}>
            <Button type="submit" variant="primary">
              Apply dates
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                dates.reset();
                filter({});
                compare("assessment");
              }}
            >
              Reset filters
            </Button>
          </div>
        </form>
        {dates.formState.errors.to && (
          <p role="alert" className="text-sm text-destructive">
            {dates.formState.errors.to.message}
          </p>
        )}
        <div className={toolsRow + " empty:hidden"}>
          {(["version", "cohort"] as const).map(
            (key) =>
              filters[key] && (
                <Button
                  key={key}
                  variant="ghost"
                  className="bg-accent"
                  onClick={() => {
                    const next = { ...filters };
                    if (key === "version" && group === "question")
                      compare("assessment");
                    delete next[key];
                    filter(next);
                  }}
                >
                  {filters[key].label}
                  <X size={15} />
                  <span className="sr-only">Remove filter</span>
                </Button>
              ),
          )}
        </div>
      </div>
      {query.isPending ? (
        <p role="status">Loading performance…</p>
      ) : query.error ? (
        <Card>
          <p role="alert">{query.error.message}</p>
          <Button onClick={() => query.refetch()}>Retry</Button>
        </Card>
      ) : (
        report && (
          <>
            <p className="text-xs text-muted-foreground">
              {filters.from || filters.to
                ? "Assignment starts · " +
                  (filters.from ?? "Beginning") +
                  " through " +
                  (filters.to ?? "today")
                : "All start dates"}{" "}
              · {report.timezone}
            </p>
            {report.summary.eligible ? (
              <Summary data={report.summary} />
            ) : (
              <Card>
                <h2>No eligible assignments</h2>
                <p>
                  Try a different start date or clear the filters. Cancelled and
                  future assignments are excluded.
                </p>
              </Card>
            )}
            <Card className="grid gap-4 overflow-hidden p-0 sm:p-0">
              <div className="flex flex-wrap items-end justify-between gap-3 px-5 pt-5">
                <label className="grid gap-1 text-sm font-medium">
                  Compare by
                  <select
                    className={control}
                    value={group}
                    onChange={(e) => {
                      resetRows();
                      compare(reportGroup.parse(e.target.value));
                    }}
                  >
                    {reportGroup.options
                      .filter(
                        (g) =>
                          (admin || g !== "instructor") &&
                          (g !== "question" || !!filters.version) &&
                          (report.cohorts || g !== "cohort"),
                      )
                      .map((g) => (
                        <option key={g} value={g}>
                          {headings[g]}
                        </option>
                      ))}
                  </select>
                </label>
                <form
                  className="flex w-full gap-2 sm:w-auto"
                  onSubmit={lookup.handleSubmit(({ text }) => {
                    search(text.trim());
                    go(1);
                  })}
                >
                  <input
                    aria-label="Search comparison rows"
                    className={control}
                    placeholder={
                      group === "question"
                        ? admin
                          ? "Search by Q number"
                          : "Q number or prompt"
                        : "Search rows"
                    }
                    maxLength={100}
                    type="search"
                    {...lookup.register("text")}
                  />
                  <Button type="submit" aria-label="Search comparisons">
                    <Search size={17} />
                  </Button>
                </form>
              </div>
              {group === "cohort" && (
                <p className="px-5 text-sm">
                  Current cohorts can overlap. Totals include eligible learners
                  outside cohorts. Select a cohort to filter the report.
                </p>
              )}
              {group === "assessment" && (
                <p className="px-5 text-sm">
                  Select a version to see question outcomes and filter the
                  report. Searching rows leaves totals unchanged.
                </p>
              )}
              {group === "question" && (
                <div className="grid gap-1 px-5 text-sm">
                  <h2>Question outcomes</h2>
                  <p>
                    {report.summary.graded
                      ? "Each question uses " +
                        report.summary.graded +
                        (report.summary.graded === 1
                          ? " finalized score"
                          : " finalized scores") +
                        ". The average includes omitted answers."
                      : "No finalized scores yet. Pending grades are excluded."}{" "}
                    Questions follow the published order.
                  </p>
                  {admin && (
                    <p>
                      Only the instructor who owns this assessment can view the
                      prompts.
                    </p>
                  )}
                </div>
              )}
              {report.questions?.length ? (
                <QuestionTable rows={report.questions} />
              ) : report.rows.length ? (
                <ComparisonTable
                  group={group}
                  rows={report.rows}
                  choose={choose}
                />
              ) : (
                <p role="status" className="px-5 py-3 text-sm">
                  No matching rows.
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3 text-sm">
                <span>Page {page}</span>
                <div className={toolsRow}>
                  <Button disabled={page === 1} onClick={() => go(page - 1)}>
                    <ChevronLeft size={14} />
                    Previous
                  </Button>
                  <Button disabled={!report.more} onClick={() => go(page + 1)}>
                    Next
                    <ChevronRight size={14} />
                  </Button>
                </div>
              </div>
            </Card>
            <ExportPanel
              userId={userId}
              organizationId={organizationId}
              source="performance"
              filters={{ ...Object.fromEntries(params), page: 1 }}
            />
            <details className="rounded-xl border border-border bg-card p-4 text-sm leading-6">
              <summary className="cursor-pointer font-medium">
                How these numbers are calculated
              </summary>
              <p className="mt-2">
                Each assignment counts its active, verified recipients once.
                Starting any attempt counts toward participation. Submitting at
                least once, including automatic submission, counts toward
                completion. Both rates use all eligible recipients.
              </p>
              <p className="mt-2">
                Scores include unreleased grades. Each learner contributes their
                highest finalized score per assignment, with ties going to the
                earliest attempt. The average weights each score equally. Pass
                rate includes only scores with a pass threshold. A dash means
                there is no qualifying score.
              </p>
              <p className="mt-2">
                Question outcomes use the same highest-scoring attempts. Blank
                text, empty selections and missing uploads count as omitted.
                Full, partial and zero marks reflect the latest grading
                decisions, including corrections. Each average is the percentage
                of available marks earned across the selected attempts.
              </p>
              <p className="mt-2">
                Date filters include both days in {report.timezone}. Monthly
                comparisons group by assignment start. Months without eligible
                assignments are omitted.
              </p>
            </details>
          </>
        )
      )}
    </div>
  );
}
