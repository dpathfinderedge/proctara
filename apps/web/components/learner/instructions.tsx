import { AssignmentResults } from "./results";
import { ExamCamera } from "./camera";
import { CameraReadiness } from "./camera-readiness";
import { Exam, Receipt, send, type Session } from "./exam";
import Link from "next/link";
import { useEffect, useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ShieldCheck,
  MonitorCheck,
  CircleCheck,
  Clock3,
} from "lucide-react";
import { learnerInstructions } from "@proctara/contracts";
import { AccessError, apiRequest, contextChannel } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { pageStack, toolsRow } from "@/components/ui/styles";
import { date } from "../assignments/shared";
import type { Scope } from "./assessments";

function browserCheck(fullscreen: boolean) {
  if (fullscreen && !document.fullscreenEnabled)
    return "Fullscreen is required. Use a compatible desktop browser or contact your instructor.";
  if (!window.isSecureContext || !globalThis.crypto?.subtle)
    return "Use a secure HTTPS connection in a current browser.";
  if (!navigator.onLine)
    return "Reconnect to the internet and run the checks again.";
  if (typeof File === "undefined" || typeof FormData === "undefined")
    return "Use a browser that supports file selection.";
  return "";
}

export function Instructions(props: Scope & { id: string }) {
  const [ended, setEnded] = useState(false);
  function leaveContext() {
    setEnded(true);
  }
  useEffect(() => {
    function restored(event: PageTransitionEvent) {
      if (event.persisted) leaveContext();
    }
    window.addEventListener("pageshow", restored);
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(contextChannel);
    if (channel) channel.onmessage = leaveContext;
    return () => {
      window.removeEventListener("pageshow", restored);
      channel?.close();
    };
  }, []);
  if (!ended) return <ExamEntry {...props} leaveContext={leaveContext} />;
  return (
    <Card>
      <h2>Check your session</h2>
      <p role="alert">
        Open instructions again with the original account and workspace. Only
        confirmed answers are saved. Active exams continue to run.
      </p>
      <Button onClick={() => location.replace("/workspace")}>
        Return to workspace
      </Button>
    </Card>
  );
}

function ExamEntry({
  id,
  userId,
  organizationId,
  leaveContext,
}: Scope & { id: string; leaveContext: () => void }) {
  const departed = useRef(false);
  const [camera] = useState(() => new ExamCamera());
  useEffect(() => {
    departed.current = false;
    function stop() {
      departed.current = true;
      camera.stop();
    }
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [camera]);
  const [session, enter] = useState<Session | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [check, setCheck] = useState<{ error: string; time: string } | null>(
    null,
  );
  const query = useQuery({
    queryKey: ["learner-instructions", organizationId, userId, id],
    retry: false,
    gcTime: 0,
    enabled: !session,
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
  const [acknowledged, confirmRules] = useState("");
  const policy = JSON.stringify([
    item?.security,
    item?.browserControls,
    item?.capturePolicy,
  ]);
  const ack = acknowledged === policy;
  const fullscreen = item?.browserControls.includes("fullscreen") ?? false;
  const webcam = item?.security === "webcam";
  const monitored = item?.security === "browser" || webcam;

  useEffect(
    () => () => {
      if (fullscreen && document.fullscreenElement)
        void document.exitFullscreen().catch(() => {});
    },
    [fullscreen],
  );
  if (session)
    return (
      <Exam
        initial={session}
        organizationId={organizationId}
        onAccessLost={leaveContext}
        onExit={() => {
          setCheck(null);
          camera.stop();
          confirmRules("");
          if (fullscreen && document.fullscreenElement)
            void document.exitFullscreen().catch(() => {});
          enter(null);
          void query.refetch();
        }}
      />
    );
  async function begin() {
    if (
      !item ||
      (webcam && !item.capturePolicy) ||
      (monitored && !ack) ||
      browserCheck(fullscreen)
    ) {
      setCheck(null);
      return;
    }
    setPending(true);
    setError("");
    let admitted = false;
    try {
      if (fullscreen && !document.fullscreenElement) {
        try {
          await document.documentElement.requestFullscreen();
        } catch {
          throw Error(
            "Allow fullscreen to enter, or contact your instructor for help.",
          );
        }
      }
      if (webcam) {
        if (departed.current) return;
        await camera.open();
        if (document.hidden || !camera.available())
          throw Error("Return to this tab and check your camera.");
      }
      const clientId = crypto.randomUUID();
      const result = await send(organizationId, id, {
        expectedUserId: userId,
        ...(item.capturePolicy ? { confirmedCapture: item.capturePolicy } : {}),
        ...(monitored ? { confirmedControls: item.browserControls } : {}),
        action: item.current ? "resume" : "start",
        number: item.current ? item.used : item.used + 1,
        revision: item.current?.revision ?? 0,
        clientId,
      });
      if (result.state === "active") {
        admitted = true;
        enter({
          clientId,
          item,
          result,
          userId,
          ...(webcam ? { camera } : {}),
        });
      } else await query.refetch();
    } catch (e) {
      if (e instanceof AccessError) return leaveContext();
      setError(e instanceof Error ? e.message : "Could not connect.");
      await query.refetch();
    } finally {
      if (!admitted) camera.stop();
      if (!admitted && fullscreen && document.fullscreenElement)
        void document.exitFullscreen().catch(() => {});
      setPending(false);
    }
  }
  async function run() {
    setCheck(null);
    const result = await query.refetch();
    if (result.isSuccess)
      setCheck({
        error: browserCheck(result.data.browserControls.includes("fullscreen")),
        time: result.data.serverTime,
      });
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
                  <dt>New attempts remaining</dt>
                  <dd>
                    {item.attemptLimit - item.used} of {item.attemptLimit}
                  </dd>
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
                  {webcam
                    ? "Webcam-assisted exam"
                    : monitored
                      ? "Browser proctoring"
                      : "Standard security"}
                </h3>
                {monitored ? (
                  <div className="mt-3 grid gap-3 leading-6">
                    {item.cameraAlternative === "approved" && (
                      <strong>
                        Browser-only alternative approved. No camera is
                        required.
                      </strong>
                    )}
                    <p>
                      Your instructor can review your attempt status, timing,
                      answer count, connection gaps and rapid resumes. Browser
                      signals can be incomplete and never prove misconduct on
                      their own.
                    </p>
                    <ul className="list-disc space-y-1 pl-5">
                      {item.browserControls.includes("focus") && (
                        <li>
                          Leaving the tab or losing window focus is reported.
                        </li>
                      )}
                      {fullscreen && (
                        <li>
                          Fullscreen is required. Exits are reported and you
                          must return to continue answering.
                        </li>
                      )}
                      {item.browserControls.includes("clipboard") && (
                        <li>
                          Copy, cut and paste are blocked inside the exam.
                          Clipboard contents stay private.
                        </li>
                      )}
                    </ul>
                    {webcam ? (
                      <p>
                        {item.capturePolicy ? (
                          <>
                            Starting or resuming opens your camera. A still is
                            taken shortly after entry and then every{" "}
                            {item.capturePolicy.intervalSeconds} seconds for
                            private review by your instructor. Images expire
                            after {item.capturePolicy.retentionHours} hours.
                            Camera interruptions are reported. No audio, video
                            recording or screen capture. Exit or submit to stop
                            the camera.
                          </>
                        ) : (
                          "Webcam entry is unavailable. Check your alternative request or contact your instructor."
                        )}
                      </p>
                    ) : (
                      <p>
                        No camera, microphone or screen recording. Contact your
                        instructor before starting if you need an accommodation.
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="mt-2">
                    Your answers are saved during the exam. Your instructor can
                    see your attempt status, timing and answer count after
                    submission, or during the exam if live monitoring is
                    included. Standard exams do not record your camera,
                    microphone or screen.
                  </p>
                )}
              </div>
            </Card>
            <Card className="grid gap-4">
              <h2 className={toolsRow}>
                <MonitorCheck size={20} className="text-primary" />
                {past ? "Entry unavailable" : "Readiness checks"}
              </h2>
              {item.receipt && <Receipt value={item.receipt} />}
              {item.used > 0 && (
                <AssignmentResults
                  organizationId={organizationId}
                  userId={userId}
                  assignmentId={id}
                />
              )}
              {past ? (
                <p>
                  This assignment is {item.window}. You cannot start an attempt.
                </p>
              ) : !item.current && item.used >= item.attemptLimit ? (
                <p>No attempts remaining.</p>
              ) : (
                <>
                  {" "}
                  {webcam && !pending && (
                    <CameraReadiness
                      started={item.used > 0}
                      id={id}
                      userId={userId}
                      organizationId={organizationId}
                      status={item.cameraAlternative}
                    />
                  )}{" "}
                  {(!webcam || item.capturePolicy) && (
                    <>
                      <p className="text-sm">
                        Check your connection, account access and browser
                        support. This will not start the timer or use an
                        attempt.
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
                          : item.current
                            ? "Resume here to take control from any other window. Your timer continues until " +
                              date(item.current.deadline) +
                              "."
                            : "Starting uses one attempt. Your timer continues even if you leave."}
                      </p>
                      {monitored && item.window === "available" && (
                        <label className="flex items-start gap-3 text-sm">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={ack}
                            onChange={(e) =>
                              confirmRules(e.target.checked ? policy : "")
                            }
                          />
                          I understand the browser rules and monitoring
                          described here.
                          {webcam && " I agree to periodic camera stills."}
                        </label>
                      )}
                      {check && !check.error && item.window === "available" && (
                        <Button
                          variant="primary"
                          disabled={
                            pending || query.isFetching || (monitored && !ack)
                          }
                          onClick={begin}
                        >
                          {pending && webcam
                            ? "Opening camera…"
                            : item.current
                              ? "Resume exam"
                              : "Start exam"}
                        </Button>
                      )}
                      {error && <p role="alert">{error}</p>}
                    </>
                  )}{" "}
                </>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
