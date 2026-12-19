import { useState } from "react";
import { Bell, Check, ChevronDown } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { alertPage, alertRead } from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { control, toolsRow } from "@/components/ui/styles";
import { kinds, stamp } from "./signal-timeline";
import type { Scope } from "./picker";

export function SignalAlerts({
  assignmentId,
  organizationId,
  userId,
  liveMonitoring,
}: Scope & { assignmentId: string; liveMonitoring: boolean }) {
  const [kind, filter] = useState("");
  const [unread, onlyUnread] = useState(false);
  const [open, toggle] = useState(false);
  const [after, page] = useState<string | null>(null);
  const client = useQueryClient();
  const prefix = [
    "assignments",
    organizationId,
    userId,
    assignmentId,
    "alerts",
    liveMonitoring,
  ];
  const path = "assignments/" + assignmentId + "/alerts";
  const params = new URLSearchParams();
  if (kind) params.set("kind", kind);
  if (unread) params.set("unread", "true");
  if (after) params.set("after", after);
  const query = useQuery({
    queryKey: [...prefix, params.toString()],
    gcTime: 0,
    retry: false,
    refetchInterval: 30000,
    queryFn: async ({ signal }) =>
      alertPage.parse(
        await apiRequest(
          path + "?" + params,
          "GET",
          undefined,
          organizationId,
          signal,
        ),
      ),
  });
  const mark = useMutation({
    mutationFn: async (signalId: string) =>
      alertRead.parse(
        await apiRequest(path + "/read", "POST", { signalId }, organizationId),
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: prefix }),
  });
  const data = query.data;
  if (query.error)
    return (
      <div role="alert">
        Alerts unavailable.{" "}
        <Button onClick={() => void query.refetch()}>Retry alerts</Button>
      </div>
    );
  return (
    <section
      className="grid min-w-0 gap-3 rounded-xl border border-border bg-card p-4 text-sm"
      aria-label="Monitoring alerts"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="ghost"
          className="px-0"
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          <Bell size={17} />
          Monitoring alerts
          <ChevronDown size={15} className={open ? "rotate-180" : ""} />
        </Button>
        <span
          role="status"
          aria-atomic="true"
          className="rounded-md bg-primary/10 px-2 py-1 text-xs font-semibold text-primary"
        >
          {data ? data.unread + " unread" : "Checking alerts…"}
        </span>
      </div>
      {open && (
        <>
          <p className="text-xs leading-5 text-muted-foreground">
            {liveMonitoring
              ? "All eligible attempts"
              : "Completed attempts only"}{" "}
            · Newest first. Marking an alert read does not resolve it. Review
            signals in the learner’s timeline.
          </p>
          <div className={toolsRow}>
            <label className="min-w-0 max-w-full">
              Alert type
              <select
                className={control}
                value={kind}
                onChange={(e) => {
                  filter(e.target.value);
                  page(null);
                }}
              >
                <option value="">All alerts</option>
                {Object.entries(kinds).map(([value, name]) => (
                  <option key={value} value={value}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-h-10 items-center gap-2">
              <input
                type="checkbox"
                checked={unread}
                onChange={(e) => {
                  onlyUnread(e.target.checked);
                  page(null);
                }}
              />
              Unread only
            </label>
          </div>
          {mark.error && (
            <p role="alert">
              Could not mark the alert read. Check your access and try again.
            </p>
          )}
          {data && (
            <>
              {!data.items.length && <p>No matching alerts.</p>}
              <ul className="divide-y divide-border">
                {data.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3"
                  >
                    <div className="min-w-0 space-y-1 wrap-anywhere">
                      <p className="font-semibold">
                        {item.learner} · Attempt {item.attempt}
                      </p>
                      <p>{kinds[item.kind]}</p>
                      <p className="text-xs text-muted-foreground">
                        {stamp(item.recordedAt)} ·{" "}
                        {item.kind === "connectionGap"
                          ? "Connectivity"
                          : item.kind === "takeover"
                            ? "Session activity"
                            : "Browser report"}
                      </p>
                    </div>
                    {item.readAt ? (
                      <span className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Check size={14} />
                        Read
                      </span>
                    ) : (
                      <Button
                        disabled={mark.isPending}
                        onClick={() => mark.mutate(item.id)}
                      >
                        Mark read
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              <div className={toolsRow}>
                {after && (
                  <Button onClick={() => page(null)}>Newest alerts</Button>
                )}
                {data.next && (
                  <Button onClick={() => page(data.next)}>Older alerts</Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
