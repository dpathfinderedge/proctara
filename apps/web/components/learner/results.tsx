"use client";
import { useState } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { ArrowLeft, Download, ChevronRight } from "lucide-react";
import { resultPage, resultDetail } from "@proctara/contracts";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { pageStack, toolsRow } from "@/components/ui/styles";
import { apiRequest } from "@/lib/identity";
import { date } from "../assignments/shared";
import type { Scope } from "./assessments";

const path = "assignments/mine/results";
function download(data: z.infer<typeof resultDetail>) {
  const { score } = data;
  const lines = [
    "Proctara · Individual result",
    data.title,
    "Attempt " + data.number,
    "Released " + data.releasedAt,
    "Reference " + data.id,
    "Score " +
      score.total +
      " / " +
      score.maximum +
      " (" +
      score.percentage +
      "%)",
    score.passed === null ? "" : score.passed ? "Passed" : "Failed",
    score.feedback,
    "",
    ...score.items.map(
      (q, i) =>
        "Question " +
        (i + 1) +
        " · " +
        q.awarded +
        " / " +
        q.maximum +
        "\n" +
        q.feedback,
    ),
  ];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
  );
  link.download = "proctara-result-" + data.id + ".txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function History({
  organizationId,
  userId,
  assignmentId,
}: Scope & { assignmentId?: string }) {
  const [pages, setPages] = useState<string[]>([]);
  const [id, select] = useState<string>();
  const after = pages.at(-1);
  const params = new URLSearchParams();
  if (assignmentId) params.set("assignmentId", assignmentId);
  if (after) params.set("after", after);
  const key = ["results", organizationId, userId];
  const list = useQuery({
    queryKey: [...key, "list", assignmentId, after],
    retry: false,
    gcTime: 0,
    enabled: !id,
    queryFn: async () =>
      resultPage.parse(
        await apiRequest(path + "?" + params, "GET", undefined, organizationId),
      ),
  });
  const detail = useQuery({
    queryKey: [...key, id],
    retry: false,
    gcTime: 0,
    enabled: !!id,
    queryFn: async () =>
      resultDetail.parse(
        await apiRequest(path + "/" + id, "GET", undefined, organizationId),
      ),
  });
  const query = id ? detail : list;
  const data = detail.data;
  const score = data?.score;
  const next = list.data?.next;
  return (
    <div className={pageStack}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {id ? (
          <Button variant="ghost" onClick={() => select(undefined)}>
            <ArrowLeft size={16} />
            All attempts
          </Button>
        ) : (
          <h2>Submission history</h2>
        )}
        <Button onClick={() => query.refetch()} disabled={query.isFetching}>
          Refresh results
        </Button>
      </div>
      {query.error ? (
        <p role="alert">{query.error.message}</p>
      ) : query.isPending ? (
        <p role="status">Loading results…</p>
      ) : id ? (
        data &&
        score && (
          <>
            <div className="grid gap-2 rounded-xl bg-muted/60 p-5">
              <h3 className="font-semibold wrap-anywhere">{data.title}</h3>
              <p className="text-sm text-muted-foreground">
                Attempt {data.number} · Released {date(data.releasedAt)}
              </p>
              <strong className="text-2xl tabular-nums">
                {score.total} / {score.maximum} · {score.percentage}%
              </strong>
              {score.passed !== null && (
                <span className="font-medium">
                  {score.passed ? "Passed" : "Failed"}
                </span>
              )}
              {score.feedback && (
                <p className="whitespace-pre-wrap wrap-anywhere">
                  {score.feedback}
                </p>
              )}
              <Button
                className="justify-self-start"
                onClick={() => download(data)}
              >
                <Download size={16} />
                Download result (.txt)
              </Button>
            </div>
            <ol className="divide-y divide-border">
              {score.items.map((q, i) => (
                <li key={i} className="grid gap-2 py-4 text-sm">
                  <div className="flex justify-between gap-2">
                    <strong>Question {i + 1}</strong>
                    <span>
                      {q.awarded} / {q.maximum}
                    </span>
                  </div>
                  {data.review?.[i] && (
                    <div className="grid gap-2 whitespace-pre-wrap wrap-anywhere">
                      <p>{data.review[i].prompt}</p>
                      <p className="border-l-2 border-primary pl-3">
                        {data.review[i].response.join("\n") || "No response"}
                      </p>
                    </div>
                  )}
                  {q.feedback && (
                    <p className="whitespace-pre-wrap wrap-anywhere">
                      {q.feedback}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </>
        )
      ) : (
        <>
          {!list.data?.items.length && <p>No submitted attempts yet.</p>}
          <ul className="divide-y divide-border">
            {list.data?.items.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm"
              >
                <div className="grid min-w-0 gap-1">
                  <strong className="wrap-anywhere">{row.title}</strong>
                  <span className="text-muted-foreground">
                    Attempt {row.number} · {date(row.finishedAt)}
                  </span>
                  {row.best && (
                    <span>
                      Highest released score · {row.best.total} /{" "}
                      {row.best.maximum} (attempt {row.best.number})
                    </span>
                  )}
                </div>
                {row.status === "released" ? (
                  <Button onClick={() => select(row.id)}>
                    View result
                    <ChevronRight size={15} />
                  </Button>
                ) : (
                  <span className="rounded-lg bg-muted px-3 py-2 font-medium">
                    {row.status === "pending"
                      ? "Grading pending"
                      : "Awaiting release"}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {(next || after) && (
            <div className={toolsRow}>
              <Button
                disabled={!after}
                onClick={() => setPages(pages.slice(0, -1))}
              >
                Previous attempts
              </Button>
              <Button
                disabled={!next}
                onClick={() => next && setPages([...pages, next])}
              >
                Next attempts
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
export function ResultsPanel(scope: Scope) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <div className={pageStack}>
        <h1>Results</h1>
        <Card>
          <History {...scope} />
        </Card>
      </div>
    </QueryClientProvider>
  );
}
export function AssignmentResults(props: Scope & { assignmentId: string }) {
  const [open, toggle] = useState(false);
  return (
    <div className="grid gap-3">
      <Button aria-expanded={open} onClick={() => toggle(!open)}>
        {open ? "Hide results" : "View results"}
      </Button>
      {open && <History {...props} />}
    </div>
  );
}
