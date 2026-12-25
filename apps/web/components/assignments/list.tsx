import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, CalendarDays, RefreshCw } from "lucide-react";
import { Analytics } from "./analytics";
import { GradingQueue } from "./grading-queue";
import { CameraDecision } from "./camera-decision";
import { SignalAlerts } from "./signal-alerts";
import { SignalTimeline } from "./signal-timeline";
import { AttemptProgress } from "./attempt-progress";
import { LiveProgress } from "./live-progress";
import {
  assignmentDetail,
  assignmentPage,
  assignmentRow,
} from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toolsRow, pageStack } from "@/components/ui/styles";
import { AssignmentEdits } from "./edits";
import { Timing } from "./timing";
import { date, Roster, Summary } from "./shared";
import type { Scope } from "./picker";

export function Assignments({ userId, organizationId }: Scope) {
  const [after, page] = useState<string | null>(null);
  const [selected, select] = useState<string>();
  const [cursor, roster] = useState<string | null>(null);
  const [confirmation, ask] = useState<"cancel" | "close">();
  const key = ["assignments", organizationId, userId];
  const client = useQueryClient();
  const list = useQuery({
    queryKey: [...key, "list", after],
    enabled: !selected,
    refetchInterval: 30000,
    queryFn: async () =>
      assignmentPage.parse(
        await apiRequest(
          "assignments" + (after ? "?after=" + after : ""),
          "GET",
          undefined,
          organizationId,
        ),
      ),
  });
  const detail = useQuery({
    queryKey: [...key, selected, cursor],
    retry: false,
    enabled: !!selected,
    gcTime: 0,
    refetchInterval: 30000,
    queryFn: async () =>
      assignmentDetail.parse(
        await apiRequest(
          "assignments/" + selected + (cursor ? "?after=" + cursor : ""),
          "GET",
          undefined,
          organizationId,
        ),
      ),
  });
  const stop = useMutation({
    mutationFn: async (action: "cancel" | "close") =>
      assignmentRow.parse(
        await apiRequest(
          "assignments/" + selected + "/stop",
          "POST",
          { action },
          organizationId,
        ),
      ),
    onSuccess: async () => {
      ask(undefined);
      await client.invalidateQueries({ queryKey: key });
    },
  });
  const query = selected ? detail : list;
  const data = detail.data;
  const row = data?.assignment;
  const action =
    row?.status === "scheduled"
      ? "cancel"
      : row?.status === "active"
        ? "close"
        : null;
  return (
    <div className={pageStack}>
      {selected && (
        <Button
          variant="ghost"
          disabled={stop.isPending}
          className="justify-self-start px-0"
          onClick={() => {
            select(undefined);
            ask(undefined);
            roster(null);
            stop.reset();
          }}
        >
          <ArrowLeft size={16} />
          All assignments
        </Button>
      )}
      {query.isPending && <p role="status">Loading assignments…</p>}
      {query.error ? (
        <p role="alert">
          {query.error.message}{" "}
          <Button variant="secondary" onClick={() => query.refetch()}>
            Retry
          </Button>
        </p>
      ) : selected ? (
        data &&
        row && (
          <Card className={pageStack}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <strong className="rounded-md bg-muted px-3 py-1 text-sm capitalize">
                {row.status}
              </strong>
              {action && confirmation !== action && (
                <Button variant="secondary" onClick={() => ask(action)}>
                  {action === "cancel"
                    ? "Cancel assignment"
                    : "Close assignment"}
                </Button>
              )}
            </div>
            {action && confirmation === action && (
              <div className="grid gap-3 rounded-xl border border-destructive/30 p-4">
                <p>
                  {action === "cancel"
                    ? "This assignment will never open."
                    : "This will immediately submit all active attempts using their last saved answers."}{" "}
                  All {row.count} recipients will lose access to start. This
                  cannot be undone.
                </p>
                <div className={toolsRow}>
                  <Button
                    variant="danger"
                    disabled={stop.isPending}
                    onClick={() => stop.mutate(action)}
                  >
                    Confirm {action === "cancel" ? "cancellation" : "closure"}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={stop.isPending}
                    onClick={() => ask(undefined)}
                  >
                    Keep assignment
                  </Button>
                </div>
              </div>
            )}
            {stop.error && <p role="alert">{stop.error.message}</p>}
            <Summary row={row} />
            {row.status !== "cancelled" && (
              <Analytics
                key={"analytics-" + row.id}
                assignmentId={row.id}
                userId={userId}
                organizationId={organizationId}
              />
            )}
            {row.status !== "scheduled" && row.status !== "cancelled" && (
              <GradingQueue
                key={row.id}
                assignmentId={row.id}
                userId={userId}
                organizationId={organizationId}
              />
            )}
            {(row.status === "active" || row.status === "closed") && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-5">
                <div>
                  <h2>
                    {data.liveMonitoring
                      ? "Attempt progress"
                      : "Completed attempts"}
                  </h2>
                  {!data.liveMonitoring && row.status === "active" && (
                    <p className="text-sm text-muted-foreground">
                      Live progress requires a plan with browser proctoring.
                    </p>
                  )}
                  {data.liveMonitoring && row.status === "active" && (
                    <LiveProgress
                      userId={userId}
                      organizationId={organizationId}
                      assignmentId={row.id}
                    />
                  )}
                  <p className="text-sm text-muted-foreground">
                    {data.liveMonitoring
                      ? "Latest attempt"
                      : "Latest submission"}{" "}
                    per learner · Updated{" "}
                    {new Date(data.observedAt).toLocaleTimeString()}
                  </p>
                </div>
                <Button
                  disabled={detail.isFetching || stop.isPending}
                  onClick={() => detail.refetch()}
                >
                  <RefreshCw size={16} aria-hidden />
                  Refresh progress
                </Button>
              </div>
            )}
            {row.security !== "standard" &&
              (row.status === "active" || row.status === "closed") && (
                <SignalAlerts
                  key={row.id + String(data.liveMonitoring)}
                  assignmentId={row.id}
                  userId={userId}
                  organizationId={organizationId}
                  liveMonitoring={data.liveMonitoring}
                />
              )}
            <AssignmentEdits
              key={row.id + ":" + row.revision}
              row={row}
              scope={{ userId, organizationId }}
              disabled={!!confirmation || stop.isPending}
              first={() => roster(null)}
            >
              {(remove, busy) => (
                <Roster
                  {...data}
                  renderTiming={(recipient) => (
                    <>
                      {(row.status === "active" || row.status === "closed") &&
                        (!data.liveMonitoring && !recipient.attempt ? (
                          <p className="my-2 w-full text-muted-foreground">
                            No submissions yet
                          </p>
                        ) : (
                          <AttemptProgress
                            attempt={recipient.attempt}
                            observedAt={data.observedAt}
                          />
                        ))}
                      {recipient.attempt?.monitoring && (
                        <SignalTimeline
                          key={String(data.liveMonitoring)}
                          userId={userId}
                          organizationId={organizationId}
                          assignmentId={row.id}
                          membershipId={recipient.id}
                        />
                      )}
                      {row.security === "webcam" && (
                        <CameraDecision
                          assignmentId={row.id}
                          recipient={recipient}
                          organizationId={organizationId}
                          userId={userId}
                          open={
                            row.status === "active" ||
                            row.status === "scheduled"
                          }
                        />
                      )}
                      <Timing
                        key={recipient.timing.revision}
                        row={row}
                        recipient={recipient}
                        scope={{ userId, organizationId }}
                        disabled={busy}
                      />
                      {remove(recipient)}
                    </>
                  )}
                  after={cursor}
                  page={roster}
                  count={row.count}
                  busy={detail.isFetching || busy}
                />
              )}
            </AssignmentEdits>
          </Card>
        )
      ) : (
        list.data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p>Schedule from a published version in assessment history.</p>
              <Link
                className="font-medium text-primary hover:underline"
                href="/workspace/assessments"
              >
                Browse assessments →
              </Link>
            </div>
            <Card className="divide-y divide-border">
              {!list.data.items.length && <p>No assignments yet.</p>}
              {list.data.items.map((item) => (
                <button
                  key={item.id}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-5 text-left hover:bg-muted"
                  onClick={() => select(item.id)}
                >
                  <CalendarDays
                    className="hidden shrink-0 text-primary sm:block"
                    size={20}
                  />
                  <span className="grid min-w-0 flex-1 gap-1">
                    <strong className="wrap-anywhere">{item.title}</strong>
                    <span className="text-xs text-muted-foreground">
                      Version {item.number} · {item.count}{" "}
                      {item.count === 1 ? "recipient" : "recipients"} ·{" "}
                      {date(item.startsAt)} –{" "}
                      {date(item.extendedUntil ?? item.endsAt)}
                    </span>
                  </span>
                  <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium capitalize">
                    {item.status}
                  </span>
                  <ChevronRight size={16} className="shrink-0" />
                </button>
              ))}
            </Card>
            <div className={toolsRow}>
              <p className="mr-auto text-xs">
                Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}
              </p>
              {after && (
                <Button variant="ghost" onClick={() => page(null)}>
                  First page
                </Button>
              )}
              {list.data.next && (
                <Button
                  variant="secondary"
                  onClick={() => page(list.data.next)}
                >
                  More assignments
                </Button>
              )}
            </div>
          </>
        )
      )}
    </div>
  );
}
