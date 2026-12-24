import { SubmissionReview } from "./submission-review";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardCheck, RefreshCw } from "lucide-react";
import { gradingPage, gradingFilter } from "@proctara/contracts";
import { Button } from "@/components/ui/button";
import { control, toolsRow } from "@/components/ui/styles";
import { apiRequest } from "@/lib/identity";
import type { Scope } from "./picker";
import { date } from "./shared";

const labels = {
  all: "All submissions",
  pending: "Pending",
  review: "Needs review",
  graded: "Graded",
};

export function GradingQueue({
  organizationId,
  userId,
  assignmentId,
}: Scope & { assignmentId: string }) {
  const [attempt, selectAttempt] = useState<string>();
  const [open, toggle] = useState(false);
  const [filter, setFilter] = useState(gradingFilter.parse("all"));
  const [pages, setPages] = useState<string[]>([]);
  const after = pages.at(-1);
  const query = useQuery({
    queryKey: [
      "assignments",
      organizationId,
      userId,
      assignmentId,
      "grading",
      filter,
      after,
    ],
    enabled: open,
    gcTime: 0,
    retry: false,
    queryFn: async () =>
      gradingPage.parse(
        await apiRequest(
          "assignments/" +
            assignmentId +
            "/grading?filter=" +
            filter +
            (after ? "&after=" + after : ""),
          "GET",
          undefined,
          organizationId,
        ),
      ),
  });
  if (attempt)
    return (
      <SubmissionReview
        userId={userId}
        organizationId={organizationId}
        assignmentId={assignmentId}
        attemptId={attempt}
        close={() => selectAttempt(undefined)}
      />
    );
  const next = query.data?.next;
  return (
    <section
      aria-label="Submission queue"
      className="grid min-w-0 gap-4 rounded-xl border border-border p-4"
    >
      <div className={toolsRow}>
        <Button
          variant="ghost"
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          <ClipboardCheck size={17} />
          Grading queue
        </Button>
        {open && (
          <>
            <select
              aria-label="Grading status"
              className={control + " sm:w-auto"}
              value={filter}
              onChange={(event) => {
                setFilter(gradingFilter.parse(event.target.value));
                setPages([]);
              }}
            >
              {gradingFilter.options.map((key) => (
                <option key={key} value={key}>
                  {labels[key]}
                </option>
              ))}
            </select>
            <Button
              variant="secondary"
              disabled={query.isFetching}
              onClick={() => query.refetch()}
            >
              <RefreshCw size={15} />
              Refresh submissions
            </Button>
          </>
        )}
      </div>
      {open && (
        <>
          {query.isPending ? (
            <p role="status">Loading submissions…</p>
          ) : query.error ? (
            <p role="alert">{query.error.message}</p>
          ) : query.data.items.length ? (
            <ul className="divide-y divide-border">
              {query.data.items.map((item) => (
                <li
                  key={item.id}
                  className="grid gap-2 py-3 text-sm sm:grid-cols-[1fr_1fr_auto_auto] sm:items-center"
                >
                  <div className="min-w-0 wrap-anywhere">
                    <strong>{item.learner}</strong>
                    <p className="text-xs text-muted-foreground">
                      {item.email}
                    </p>
                  </div>
                  <div>
                    <span>Attempt {item.number}</span>
                    <p className="text-xs text-muted-foreground">
                      <time dateTime={item.submittedAt}>
                        {date(item.submittedAt)}
                      </time>
                    </p>
                  </div>
                  <span
                    className={
                      "w-fit rounded-md px-2 py-1 text-xs font-semibold " +
                      (item.status === "review"
                        ? "bg-primary/10 text-primary"
                        : "bg-muted text-foreground")
                    }
                  >
                    {labels[item.status]}
                  </span>
                  <Button
                    disabled={item.status === "pending"}
                    onClick={() => selectAttempt(item.id)}
                  >
                    Review submission
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              No submissions on this page for the selected status.
            </p>
          )}
          {(after || next) && (
            <div className={toolsRow}>
              <Button
                variant="secondary"
                disabled={!after}
                onClick={() => setPages(pages.slice(0, -1))}
              >
                Previous submissions
              </Button>
              <Button
                variant="secondary"
                disabled={!next}
                onClick={() => next && setPages([...pages, next])}
              >
                Next submissions
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
