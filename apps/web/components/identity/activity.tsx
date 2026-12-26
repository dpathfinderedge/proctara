import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { activityResponse } from "@proctara/contracts";
import {
  ArrowUpRight,
  CalendarDays,
  ChartNoAxesCombined,
  RefreshCw,
} from "lucide-react";
import { command } from "@/lib/identity";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { rate } from "../analytics/summary";

function AssignmentTitle({
  item,
}: {
  item: {
    title: string;
    versionNumber: number;
    security: "standard" | "browser" | "webcam" | null;
  };
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <span className="min-w-0 font-semibold wrap-anywhere">{item.title}</span>
      <span className="text-xs text-muted-foreground">
        v{item.versionNumber}
        {item.security &&
          " · " +
            { standard: "Standard", browser: "Browser", webcam: "Webcam" }[
              item.security
            ]}
      </span>
    </div>
  );
}

function Action({ href, children }: { href: string; children: string }) {
  return (
    <Link
      href={"/workspace/" + href}
      className="inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
    >
      {children}
      <ArrowUpRight size={16} aria-hidden />
    </Link>
  );
}

export function ActivityPanel({
  userId,
  organizationId,
  role,
}: {
  userId: string;
  organizationId: string;
  role: string;
}) {
  const query = useQuery({
    queryKey: ["activity", userId, organizationId, role],
    gcTime: 0,
    refetchInterval: 60000,
    queryFn: async () => {
      const data = activityResponse.parse(
        await command(
          "organization/activity",
          "GET",
          undefined,
          organizationId,
        ),
      );
      if (data.role !== role)
        throw Error("Your role changed. Reload this workspace.");
      return data;
    },
  });
  if (query.isPending) return <p role="status">Loading dashboard…</p>;
  if (query.error)
    return (
      <Card>
        <p role="alert">{query.error.message}</p>
        <Button onClick={() => query.refetch()}>Retry</Button>
      </Card>
    );
  const data = query.data;
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: data.timezone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const personal = data.role === "learner";
  const stats = personal
    ? []
    : [
        ["Assessments", data.assessments, "Excludes archived"],
        [
          "Learners",
          data.learners,
          data.instructors === null
            ? "Active in this organization"
            : data.instructors === 1
              ? "1 active instructor"
              : data.instructors + " active instructors",
        ],
        [
          "Completion",
          rate(data.completed, data.eligible),
          data.completed + " of " + data.eligible + " submitted",
        ],
        [
          "Pass rate",
          rate(data.passed, data.assessed),
          data.assessed
            ? data.passed + " of " + data.assessed + " passed"
            : "No grades with a pass threshold",
        ],
      ];
  return (
    <section aria-label="Assessment activity" className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2>
            {personal ? "Your assessment schedule" : "Assessment activity"}
          </h2>
          <p className="mt-1 text-sm">
            {personal
              ? "Your personal deadlines"
              : data.role === "admin"
                ? "Across the organization"
                : "Across your assignments"}{" "}
            · {data.timezone}
          </p>
        </div>
        <Button disabled={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw size={15} />
          Refresh activity
        </Button>
      </div>
      {!personal && (
        <Card className="grid gap-5">
          <dl className="grid grid-cols-2 gap-x-3 gap-y-5 xl:grid-cols-4">
            {stats.map(([label, value, caption]) => (
              <div
                key={label}
                className="even:border-l even:border-border even:pl-4 xl:border-l xl:border-border xl:pl-5 xl:first:border-0 xl:first:pl-0"
              >
                <dt className="text-sm font-medium text-muted-foreground">
                  {label}
                </dt>
                <dd className="my-1 text-2xl font-semibold tracking-tight tabular-nums">
                  {value}
                </dd>
                <dd className="text-xs text-muted-foreground">{caption}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-3 text-sm">
            <span>
              Average score{" "}
              <strong>
                {data.average === null ? "—" : data.average + "%"}
              </strong>
            </span>
            <span>
              <strong>{data.pending}</strong> awaiting grading
            </span>
            <Action href="analytics">Results &amp; analytics</Action>
          </div>
          <p className="text-xs">
            Scores use each learner’s highest finalized attempt per started
            assignment. Pass rate includes only grades with a pass threshold. A
            dash means there is no qualifying data.
          </p>
        </Card>
      )}
      <div className="grid min-w-0 gap-4 xl:grid-cols-2">
        <Card className="flex flex-col">
          <h2 className="flex items-center gap-2">
            <CalendarDays size={18} className="text-primary" />
            Active and upcoming
          </h2>
          {data.schedule.length ? (
            <ul className="my-3 divide-y divide-border">
              {data.schedule.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1 basis-40">
                    <AssignmentTitle item={item} />
                    {item.state === "upcoming" && (
                      <p className="mt-1 text-xs">
                        Starts{" "}
                        <time dateTime={item.startsAt}>
                          {format.format(new Date(item.startsAt))}
                        </time>
                      </p>
                    )}
                    <p className="mt-1 text-xs">
                      Due{" "}
                      <time dateTime={item.deadline}>
                        {format.format(new Date(item.deadline))}
                      </time>
                    </p>
                  </div>
                  <span className="rounded-md bg-accent px-2 py-1 text-xs font-medium text-primary">
                    {
                      {
                        running: "In progress",
                        open: "Open",
                        upcoming: "Upcoming",
                      }[item.state]
                    }
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="my-5 text-sm">No active or upcoming assignments.</p>
          )}
          <div className="mt-auto flex flex-wrap gap-x-5 border-t border-border pt-2">
            {personal ? (
              <Action href="my-assessments">My assessments</Action>
            ) : data.role === "admin" ? (
              <Action href="assessments">Assessment oversight</Action>
            ) : (
              <>
                <Action href="assignments">Assignments and grading</Action>
                {data.monitor && (
                  <Action href="monitoring">Live monitoring</Action>
                )}
              </>
            )}
          </div>
        </Card>
        <Card className="flex flex-col">
          <h2 className="flex items-center gap-2">
            <ChartNoAxesCombined size={18} className="text-primary" />
            {personal ? "Released results" : "Recently graded"}
          </h2>
          {personal && (
            <p className="mt-1 text-sm">
              Submitted attempts · {data.submitted}
            </p>
          )}
          {data.recent.length ? (
            <ol className="my-3 divide-y divide-border">
              {data.recent.map((item, i) => (
                <li
                  className="flex items-center justify-between gap-4 py-3 text-sm"
                  key={i}
                >
                  <div className="min-w-0">
                    <AssignmentTitle item={item} />
                    <p className="mt-1 text-xs">
                      Attempt {item.number} ·{" "}
                      <time dateTime={item.at}>
                        {format.format(new Date(item.at))}
                      </time>
                    </p>
                  </div>
                  <strong className="tabular-nums">
                    {Number(item.score)}%
                  </strong>
                </li>
              ))}
            </ol>
          ) : (
            <p className="my-5 text-sm">
              {personal
                ? "No results have been released yet."
                : "No finalized grades yet."}
            </p>
          )}
          <div className="mt-auto border-t border-border pt-2">
            {personal ? (
              <Action href="results">Result history</Action>
            ) : (
              <Action href="analytics">Explore performance</Action>
            )}
          </div>
        </Card>
      </div>
    </section>
  );
}
