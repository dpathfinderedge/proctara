"use client";
import { useState } from "react";
import Link from "next/link";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Clock3,
} from "lucide-react";
import {
  learnerAssignments,
  type learnerAssignment,
  type myAssignmentsQuery,
} from "@proctara/contracts";
import type { z } from "zod";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { pageStack, toolsRow } from "@/components/ui/styles";
import { date } from "../assignments/shared";
import { Instructions } from "./instructions";

export type Scope = { organizationId: string; userId: string };
type Window = z.infer<typeof myAssignmentsQuery>["window"];
const labels = { available: "Available", upcoming: "Upcoming", past: "Past" };
const base = "/workspace/my-assessments";
function useAssignments(scope: Scope, window: Window, after: string | null) {
  return useQuery({
    queryKey: [
      "learner-assignments",
      scope.organizationId,
      scope.userId,
      window,
      after,
    ],
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
    queryFn: async () =>
      learnerAssignments.parse(
        await apiRequest(
          "assignments/mine?window=" +
            window +
            (after ? "&after=" + after : ""),
          "GET",
          undefined,
          scope.organizationId,
        ),
      ),
  });
}
function Entry({ item }: { item: z.infer<typeof learnerAssignment> }) {
  const upcoming = item.window === "upcoming";
  return (
    <Link
      href={base + "/" + item.id}
      prefetch={false}
      className="group flex min-w-0 items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary sm:gap-5 sm:p-5"
    >
      <span className="hidden size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary sm:flex">
        <ClipboardList size={21} />
      </span>
      <div className="grid min-w-0 flex-1 gap-2">
        <div className={toolsRow}>
          <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium capitalize">
            {item.current
              ? "In progress"
              : item.receipt && item.used === item.attemptLimit
                ? "Submitted"
                : item.window}
          </span>
          <span className="text-xs text-muted-foreground">
            Version {item.versionNumber} · {item.attemptLimit - item.used}{" "}
            attempts left
          </span>
        </div>
        <strong className="text-base font-semibold wrap-anywhere">
          {item.title}
        </strong>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Clock3 size={15} />
            {item.durationMinutes} min
          </span>
          <span className="flex items-center gap-1.5">
            <CalendarDays size={15} className="shrink-0" />
            {upcoming
              ? "Opens"
              : item.window === "available"
                ? "Due"
                : "Deadline"}{" "}
            {date(upcoming ? item.startsAt : item.deadline)}
          </span>
        </div>
      </div>
      <ChevronRight
        className="shrink-0 text-muted-foreground group-hover:text-primary"
        size={18}
      />
    </Link>
  );
}
function Results({
  query,
  limit,
}: {
  query: ReturnType<typeof useAssignments>;
  limit?: number;
}) {
  if (query.error)
    return (
      <p role="alert">
        Unable to load assessments.{" "}
        <Button onClick={() => query.refetch()}>Retry</Button>
      </p>
    );
  if (!query.data) return <p role="status">Loading assessments…</p>;
  return (
    <>
      {query.data.items.slice(0, limit).map((item) => (
        <Entry key={item.id} item={item} />
      ))}
    </>
  );
}
function Zone() {
  return (
    <p className="text-xs text-muted-foreground">
      Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}
    </p>
  );
}
export function LearnerHome(scope: Scope) {
  const available = useAssignments(scope, "available", null);
  const upcoming = useAssignments(scope, "upcoming", null);
  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>My assessments</h2>
        <Link
          className="flex items-center gap-2 text-sm font-semibold text-primary hover:underline"
          href={base}
        >
          View all <ArrowRight size={15} />
        </Link>
      </div>
      <Results query={available} limit={3} />
      <Results query={upcoming} limit={2} />
      {available.isSuccess &&
        upcoming.isSuccess &&
        !available.data.items.length &&
        !upcoming.data.items.length && (
          <Card>No available or upcoming assessments.</Card>
        )}
      <Zone />
    </section>
  );
}
function Collection(scope: Scope) {
  const [section, choose] = useState<Window>("available");
  const [history, pages] = useState<string[]>([]);
  const query = useAssignments(scope, section, history.at(-1) ?? null);
  const next = query.data?.next;
  return (
    <div className={pageStack}>
      <div className="space-y-2">
        <h1>My assessments</h1>
        <Zone />
      </div>
      <div className={toolsRow} role="group" aria-label="Availability">
        {(["available", "upcoming", "past"] as const).map((w) => (
          <Button
            key={w}
            variant={section === w ? "primary" : "ghost"}
            aria-pressed={section === w}
            onClick={() => {
              choose(w);
              pages([]);
            }}
          >
            {labels[w]}
          </Button>
        ))}
      </div>
      <div className="grid gap-3">
        <Results query={query} />
        {query.isSuccess && !query.data.items.length && (
          <Card>
            <h2>No {labels[section].toLowerCase()} assessments</h2>
            <p className="mt-2">
              {section === "available"
                ? "Check Upcoming for scheduled assessments."
                : section === "upcoming"
                  ? "New scheduled assessments will appear here."
                  : "Closed and cancelled assessments will appear here."}
            </p>
          </Card>
        )}
      </div>
      <div className={toolsRow}>
        {history.length > 0 && (
          <Button onClick={() => pages(history.slice(0, -1))}>
            Previous page
          </Button>
        )}
        {next && (
          <Button onClick={() => pages([...history, next])}>Next page</Button>
        )}
      </div>
    </div>
  );
}
export function LearnerPanel({ id, ...scope }: Scope & { id: string | null }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      {id ? (
        <Instructions
          key={scope.organizationId + scope.userId + id}
          {...scope}
          id={id}
        />
      ) : (
        <Collection {...scope} />
      )}
    </QueryClientProvider>
  );
}
