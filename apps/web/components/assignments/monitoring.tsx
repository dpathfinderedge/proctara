import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronRight,
  ChevronDown,
  Radio,
  RefreshCw,
  Flag,
  Users,
  Clock3,
} from "lucide-react";
import {
  monitoringPage,
  monitoringDetail,
  monitorFilter,
} from "@proctara/contracts";
import type { z } from "zod";
import { apiRequest } from "@/lib/identity";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toolsRow } from "@/components/ui/styles";
import { date } from "./shared";
import { LiveProgress } from "./live-progress";
import { SignalTimeline, stamp } from "./signal-timeline";
import { SignalAlerts } from "./signal-alerts";
import { AttemptProgress } from "./attempt-progress";
import type { Scope } from "./picker";

type Filter = z.infer<typeof monitorFilter>;
type Board = z.infer<typeof monitoringDetail>;
const labels = {
  all: "All learners",
  active: "In progress",
  waiting: "Not started",
  submitted: "Submitted",
  uncertain: "Connection uncertain",
  flagged: "Needs review",
};
const modes = { standard: "Standard", browser: "Browser", webcam: "Webcam" };
function Pager({
  after,
  next,
  page,
}: {
  after: string | null;
  next: string | null;
  page: (id: string | null) => void;
}) {
  return (
    <div className={toolsRow}>
      {after && <Button onClick={() => page(null)}>First page</Button>}
      {next && (
        <Button onClick={() => page(next)}>
          Next page <ChevronRight size={15} />
        </Button>
      )}
    </div>
  );
}
export function Monitoring({ userId, organizationId }: Scope) {
  const [id, select] = useState("");
  const [after, page] = useState<string | null>(null);
  const list = useQuery({
    queryKey: ["assignments", organizationId, userId, "live", after],
    enabled: !id,
    gcTime: 0,
    refetchInterval: 30000,
    networkMode: "always",
    queryFn: async ({ signal }) =>
      monitoringPage.parse(
        await apiRequest(
          "assignments/live" + (after ? "?after=" + after : ""),
          "GET",
          undefined,
          organizationId,
          signal,
        ),
      ),
  });
  if (id)
    return (
      <>
        <Button
          variant="ghost"
          className="justify-self-start px-0"
          onClick={() => select("")}
        >
          <ArrowLeft size={16} />
          Open assignments
        </Button>
        <Sessions
          organizationId={organizationId}
          userId={userId}
          assignmentId={id}
        />
      </>
    );
  if (list.isError) return <Retry retry={() => void list.refetch()} />;
  if (!list.data) return <p role="status">Checking live monitoring access…</p>;
  if (!list.data.enabled)
    return (
      <Card>
        <h2>Live monitoring is unavailable on this plan</h2>
        <p>
          Open Assignments to review completed attempts, or contact your
          organization admin.
        </p>
        <Link
          href="/workspace/assignments"
          className="mt-4 inline-block font-medium text-primary"
        >
          View assignments →
        </Link>
      </Card>
    );
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>Open assignments</h2>
        <Button disabled={list.isFetching} onClick={() => void list.refetch()}>
          <RefreshCw size={15} />
          Refresh
        </Button>
      </div>
      <p className="my-3 text-sm text-muted-foreground">
        Choose an assignment to see learner progress and review signals.
      </p>
      {!list.data.items.length && (
        <p role="status" className="py-5">
          No open assignments here. Scheduled exams appear when their window
          opens.
        </p>
      )}
      <ul className="divide-y divide-border">
        {list.data.items.map((row) => (
          <li key={row.id}>
            <button
              onClick={() => select(row.id)}
              className="flex w-full items-center gap-3 rounded-xl px-2 py-5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary sm:px-4"
            >
              <span className="hidden rounded-xl bg-primary/10 p-3 text-primary sm:block">
                <Radio aria-hidden size={20} />
              </span>
              <span className="grid min-w-0 flex-1 gap-2">
                <strong>{row.title}</strong>
                <span className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                  <span>
                    Version {row.number} · {modes[row.security]}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users size={14} />
                    {row.count} {row.count === 1 ? "learner" : "learners"}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Clock3 size={14} />
                    Until {date(row.extendedUntil ?? row.endsAt)}
                  </span>
                </span>
              </span>
              <ChevronRight className="shrink-0 text-primary" size={18} />
            </button>
          </li>
        ))}
      </ul>
      <Pager after={after} next={list.data.next} page={page} />
    </Card>
  );
}
function Retry({ retry }: { retry: () => void }) {
  return (
    <Card>
      <p role="alert">
        Monitoring unavailable. Check your connection and workspace access.
      </p>
      <Button className="mt-3" onClick={retry}>
        Try again
      </Button>
    </Card>
  );
}

function Sessions(scope: Scope & { assignmentId: string }) {
  const { organizationId, userId, assignmentId } = scope;
  const [filter, choose] = useState<Filter>("all");
  const [after, page] = useState<string | null>(null);
  const params = new URLSearchParams({ filter });
  if (after) params.set("after", after);
  const query = useQuery<Board>({
    queryKey: [
      "assignments",
      organizationId,
      userId,
      assignmentId,
      "monitor",
      filter,
      after,
    ],
    gcTime: 0,
    // Keep keyboard focus and the assignment socket while switching filters.
    // Never render learners from a previous page under the new filter.
    placeholderData: (previous) =>
      previous ? { ...previous, items: [], next: null } : undefined,
    refetchInterval: 15000,
    networkMode: "always",
    queryFn: async ({ signal }) =>
      monitoringDetail.parse(
        await apiRequest(
          "assignments/" + assignmentId + "/monitoring?" + params,
          "GET",
          undefined,
          organizationId,
          signal,
        ),
      ),
  });
  if (query.isError) return <Retry retry={() => void query.refetch()} />;
  const board = query.data;
  if (!board) return <p role="status">Loading sessions…</p>;
  const row = board.assignment;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 className="wrap-anywhere">{row.title}</h2>
          <p className="text-sm text-muted-foreground">
            Version {row.number} · {modes[row.security]} · Updated{" "}
            {stamp(board.observedAt)}
          </p>
        </div>
        <div className={toolsRow}>
          {row.status === "active" ? (
            <LiveProgress {...scope} />
          ) : (
            <strong>Assignment closed</strong>
          )}
          <Button
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            <RefreshCw size={15} />
            Refresh
          </Button>
        </div>
      </div>
      <div
        role="group"
        aria-label="Filter learner sessions"
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6"
      >
        {monitorFilter.options.map((value) => (
          <button
            key={value}
            aria-pressed={filter === value}
            onClick={() => {
              choose(value);
              page(null);
            }}
            className={cn(
              "flex min-w-0 flex-col items-start justify-between gap-2 rounded-xl border p-3 text-left text-xs font-medium sm:p-4",
              filter === value
                ? "border-primary bg-primary/10 text-primary"
                : "border-border bg-card text-muted-foreground hover:border-primary/60",
            )}
          >
            {labels[value]}
            <span className="text-2xl font-semibold tabular-nums text-foreground">
              {board.counts[value]}
            </span>
          </button>
        ))}
      </div>
      {row.security !== "standard" && (
        <SignalAlerts {...scope} liveMonitoring />
      )}
      <Card className="p-0 sm:p-0">
        <div className="grid gap-1 px-5 py-4">
          <h2>Learner sessions</h2>
          <p className="text-xs leading-5 text-muted-foreground">
            Latest attempt per learner.{" "}
            {row.security === "standard"
              ? "Standard exams do not report connection signals."
              : "A gap over 45 seconds makes the connection uncertain. Unreviewed signals and follow-ups need review. Signals alone do not prove misconduct."}
          </p>
        </div>
        {query.isPlaceholderData ? (
          <p className="px-5 pb-5 text-sm" role="status">
            Loading sessions…
          </p>
        ) : (
          !board.items.length && (
            <p
              className="border-t border-border px-5 py-6 text-sm"
              role="status"
            >
              No learners match this filter on this page.
            </p>
          )
        )}
        {board.items.map((item) => (
          <Learner
            key={item.id}
            scope={scope}
            item={item}
            observedAt={board.observedAt}
          />
        ))}
      </Card>
      <Pager after={after} next={board.next} page={page} />
    </>
  );
}

function Learner({
  item,
  scope,
  observedAt,
}: {
  item: Board["items"][number];
  scope: Scope & { assignmentId: string };
  observedAt: string;
}) {
  const [open, expand] = useState(false);
  const a = item.attempt;
  const status = !a
    ? "Not started"
    : a.state === "inProgress"
      ? "In progress"
      : a.state === "finalizing"
        ? "Finalizing"
        : a.state === "expired"
          ? "Time expired"
          : a.state === "closed"
            ? "Closed"
            : "Submitted";
  const minutes = a
    ? Math.ceil((Date.parse(a.deadline) - Date.parse(observedAt)) / 60000)
    : 0;
  return (
    <div className="border-t border-border">
      <button
        className="grid w-full grid-cols-[1fr_auto] items-center gap-3 px-5 py-4 text-left text-sm hover:bg-muted/50 focus-visible:-outline-offset-2 md:grid-cols-[minmax(0,1.5fr)_1fr_1fr_auto]"
        aria-expanded={open}
        onClick={() => expand(!open)}
      >
        <span className="grid min-w-0 gap-1 wrap-anywhere">
          <strong>{item.name}</strong>
          <span className="text-xs text-muted-foreground">{item.email}</span>
        </span>
        <span className="row-start-2 grid gap-1 md:row-auto">
          <span className="font-medium">
            {status}
            {a?.state === "inProgress" && " · " + minutes + " min left"}
          </span>
          {a && (
            <span className="text-xs text-muted-foreground">
              {a.answered} of {a.total} answered
            </span>
          )}
        </span>
        <span className="col-start-1 grid gap-1 text-xs md:col-auto">
          {item.uncertain && <strong>Connection uncertain</strong>}
          {item.needsReview && (
            <strong className="flex items-center gap-1 text-primary">
              <Flag aria-hidden size={14} />
              Needs review
            </strong>
          )}
          {a?.monitoring && (
            <span className="text-muted-foreground">
              Last contact {stamp(a.monitoring.lastContactAt)}
            </span>
          )}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "col-start-2 row-start-1 text-primary md:col-auto md:row-auto",
            open && "rotate-180",
          )}
          size={17}
        />
      </button>
      {open && (
        <div
          role="region"
          aria-label={"Session for " + item.name}
          className="px-5 pt-2 pb-5 text-sm"
        >
          {item.cameraAlternative === "approved" && (
            <p className="mb-3 inline-flex items-center rounded-md bg-muted px-2.5 py-1.5 text-xs font-medium">
              Browser-only alternative approved
            </p>
          )}
          <AttemptProgress attempt={a} observedAt={observedAt} />
          {a?.monitoring && (
            <SignalTimeline {...scope} membershipId={item.id} />
          )}
        </div>
      )}
    </div>
  );
}
