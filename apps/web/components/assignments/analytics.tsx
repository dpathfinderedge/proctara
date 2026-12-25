import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChartNoAxesColumn, ChevronDown } from "lucide-react";
import { assignmentAnalytics } from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import type { Scope } from "./picker";

function rate(count: number, total: number) {
  return total ? Number(((100 * count) / total).toFixed(1)) + "%" : "—";
}
const labels = ["0–<20%", "20–<40%", "40–<60%", "60–<80%", "80–100%"];
export function Analytics({
  userId,
  organizationId,
  assignmentId,
}: Scope & { assignmentId: string }) {
  const [open, toggle] = useState(false);
  const query = useQuery({
    queryKey: [
      "assignments",
      organizationId,
      userId,
      assignmentId,
      "analytics",
    ],
    enabled: open,
    retry: false,
    gcTime: 0,
    queryFn: async () =>
      assignmentAnalytics.parse(
        await apiRequest(
          "assignments/" + assignmentId + "/analytics",
          "GET",
          undefined,
          organizationId,
        ),
      ),
  });
  const d = query.data;
  return (
    <section
      aria-label="Assignment analytics"
      className="min-w-0 rounded-xl border border-border"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <Button
          variant="ghost"
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          <ChartNoAxesColumn size={18} />
          Assignment analytics
          <ChevronDown size={16} className={open ? "rotate-180" : ""} />
        </Button>
        {open && (
          <Button disabled={query.isFetching} onClick={() => query.refetch()}>
            Refresh metrics
          </Button>
        )}
      </div>
      {open && (
        <div className="grid gap-5 px-5 pb-5 text-sm">
          {query.isPending ? (
            <p role="status">Loading metrics…</p>
          ) : query.error ? (
            <p role="alert">{query.error.message}</p>
          ) : (
            d &&
            (!d.eligible ? (
              <p>No eligible learners on this roster.</p>
            ) : (
              <>
                <dl className="grid grid-cols-1 gap-5 border-y border-border py-5 sm:grid-cols-2 xl:grid-cols-4">
                  {[
                    [
                      "Participation",
                      rate(d.started, d.eligible),
                      d.started + " of " + d.eligible + " started",
                    ],
                    [
                      "Completion",
                      rate(d.completed, d.eligible),
                      d.completed + " of " + d.eligible + " submitted",
                    ],
                    [
                      "Average score",
                      d.average === null ? "—" : d.average + "%",
                      d.graded + " graded learners",
                    ],
                    [
                      "Pass rate",
                      rate(d.passed, d.assessed),
                      d.assessed
                        ? d.passed + " of " + d.assessed + " passed"
                        : "No graded pass threshold",
                    ],
                  ].map(([name, value, detail]) => (
                    <div key={name} className="grid gap-1">
                      <dt className="font-medium text-muted-foreground">
                        {name}
                      </dt>
                      <dd className="text-2xl font-semibold tabular-nums">
                        {value}
                      </dd>
                      <dd className="text-xs text-muted-foreground">
                        {detail}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">Score distribution</h3>
                  <span className="text-xs text-muted-foreground">
                    Pending submissions · {d.pending}
                  </span>
                </div>
                {d.graded ? (
                  <ul className="grid gap-2.5">
                    {d.bands.map((count, i) => (
                      <li
                        key={i}
                        className="flex items-center gap-3 text-xs tabular-nums"
                      >
                        <span className="w-16">{labels[i]}</span>
                        <span
                          aria-hidden
                          className="h-2 flex-1 overflow-hidden rounded-full bg-muted"
                        >
                          <span
                            className="block h-full rounded-full bg-primary"
                            style={{ width: (100 * count) / d.graded + "%" }}
                          />
                        </span>
                        <span className="w-10 text-right font-semibold">
                          {count}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No finalized grades yet.</p>
                )}
                <p className="text-xs leading-5 text-muted-foreground">
                  Participation and completion count each eligible learner once.
                  Scores use each learner’s highest finalized attempt, including
                  unreleased grades. Pass rate excludes attempts without a pass
                  threshold.
                </p>
              </>
            ))
          )}
        </div>
      )}
    </section>
  );
}
