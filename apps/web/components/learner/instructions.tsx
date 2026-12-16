import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ShieldCheck,
  MonitorCheck,
  CircleCheck,
  Clock3,
} from "lucide-react";
import { learnerInstructions } from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { pageStack, toolsRow } from "@/components/ui/styles";
import { date } from "../assignments/shared";
import type { Scope } from "./assessments";

function browserCheck() {
  if (!window.isSecureContext || !globalThis.crypto?.subtle)
    return "Use a secure HTTPS connection in a current browser.";
  if (!navigator.onLine)
    return "Reconnect to the internet and run the checks again.";
  if (typeof File === "undefined" || typeof FormData === "undefined")
    return "Use a browser that supports file selection.";
  return "";
}

export function Instructions({
  id,
  userId,
  organizationId,
}: Scope & { id: string }) {
  const [check, setCheck] = useState<{ error: string; time: string } | null>(
    null,
  );
  const query = useQuery({
    queryKey: ["learner-instructions", organizationId, userId, id],
    retry: false,
    gcTime: 0,
    refetchInterval: 30000,
    networkMode: "always",
    queryFn: async ({ signal }) =>
      learnerInstructions.parse(
        await apiRequest(
          "assignments/mine/" + id,
          "GET",
          undefined,
          organizationId,
          AbortSignal.any([signal, AbortSignal.timeout(12000)]),
        ),
      ),
  });
  const item = query.data;
  async function run() {
    setCheck(null);
    const result = await query.refetch();
    if (result.isSuccess)
      setCheck({ error: browserCheck(), time: result.data.serverTime });
  }
  const past = item?.window === "closed" || item?.window === "cancelled";
  return (
    <div className={pageStack}>
      <Link
        href="/workspace/my-assessments"
        className="inline-flex min-h-10 items-center gap-2 justify-self-start text-sm font-medium text-primary hover:underline"
      >
        <ArrowLeft size={16} />
        My assessments
      </Link>
      {query.isPending ? (
        <p role="status">Checking assignment access…</p>
      ) : query.error || !item ? (
        <Card>
          <h1>Assessment unavailable</h1>
          <p role="alert" className="my-3">
            Check your connection and active organization. If the problem
            continues, ask your instructor to confirm your access.
          </p>
          <Button
            onClick={() => {
              setCheck(null);
              void query.refetch();
            }}
          >
            Retry
          </Button>
        </Card>
      ) : (
        <>
          <header className="space-y-2">
            <div className={toolsRow}>
              <span className="rounded-md bg-primary/10 px-2 py-1 text-xs font-semibold text-primary capitalize">
                {item.window}
              </span>
              <span className="text-sm text-muted-foreground">
                Version {item.versionNumber}
              </span>
            </div>
            <h1 className="wrap-anywhere">{item.title}</h1>
          </header>
          <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,0.7fr)]">
            <Card className="grid gap-5">
              <h2 className={toolsRow}>
                <Clock3 size={19} className="text-primary" />
                Your assessment
              </h2>
              <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 [&_dt]:mb-1 [&_dt]:text-xs [&_dt]:text-muted-foreground [&_dd]:font-semibold">
                <div>
                  <dt>Opens</dt>
                  <dd>{date(item.startsAt)}</dd>
                </div>
                <div>
                  <dt>Your deadline</dt>
                  <dd>{date(item.deadline)}</dd>
                </div>
                <div>
                  <dt>Time allowed</dt>
                  <dd>{item.durationMinutes} minutes</dd>
                </div>
                <div>
                  <dt>Attempt limit</dt>
                  <dd>{item.attemptLimit}</dd>
                </div>
              </dl>
              <p className="text-xs text-muted-foreground">
                Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}.
                Your deadline applies even if you have time left.
              </p>
              <div className="grid gap-3 border-t border-border pt-5 text-sm">
                <h2>Instructions</h2>
                {[...new Set([item.assessmentInstructions, item.instructions])]
                  .filter(Boolean)
                  .map((line, index) => (
                    <p
                      key={index}
                      className="whitespace-pre-wrap wrap-anywhere"
                    >
                      {line}
                    </p>
                  ))}
                <p>
                  {item.navigation === "forward"
                    ? "Move forward only. You cannot return to previous questions."
                    : "You can return to earlier questions before submitting."}
                </p>
              </div>
              <div className="rounded-xl bg-muted/50 p-4 text-sm">
                <h3 className={toolsRow}>
                  <ShieldCheck size={18} className="text-primary" />
                  Standard security
                </h3>
                <p className="mt-2">
                  Your answers and attempt times are recorded during the exam.
                  No camera, microphone or screen recording is required.
                </p>
              </div>
            </Card>
            <Card className="grid gap-4">
              <h2 className={toolsRow}>
                <MonitorCheck size={20} className="text-primary" />
                {past ? "Entry unavailable" : "Readiness checks"}
              </h2>
              {past ? (
                <p>
                  This assignment is {item.window}. You cannot start an attempt.
                </p>
              ) : (
                <>
                  <p className="text-sm">
                    Check your connection, account access and browser support.
                    This will not start the timer or use an attempt.
                  </p>
                  <Button
                    variant="primary"
                    onClick={run}
                    disabled={query.isFetching}
                  >
                    {query.isFetching
                      ? "Checking access…"
                      : check
                        ? "Check again"
                        : "Run checks"}
                  </Button>
                  {check &&
                    (check.error ? (
                      <p role="alert" className="text-sm text-destructive">
                        {check.error}
                      </p>
                    ) : (
                      <div
                        role="status"
                        className="grid gap-2 rounded-xl border border-border p-4 text-sm"
                      >
                        <strong className={toolsRow}>
                          <CircleCheck size={17} className="text-primary" />
                          Checks passed
                        </strong>
                        Connection, access and browser verified.
                        <span className="text-xs text-muted-foreground">
                          Checked {date(check.time)}
                        </span>
                      </div>
                    ))}
                  <p className="border-t border-border pt-4 text-sm text-muted-foreground">
                    {item.window === "upcoming"
                      ? "This assessment opens " + date(item.startsAt) + "."
                      : "The assessment window is open. Starting attempts is not enabled yet."}
                  </p>
                </>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
