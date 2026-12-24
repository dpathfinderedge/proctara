import type { ExamCamera } from "./camera";
import { CameraMonitor } from "./camera-monitor";
import { BrowserMonitor } from "./browser-monitor";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  FileAnswer,
  Illustration,
  transfer,
  type FileAction,
} from "./exam-files";
import { QuestionNavigator } from "./question-navigator";
import {
  Flag,
  Clock3,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
} from "lucide-react";
import type { z } from "zod";
import {
  examResponse,
  examUpload,
  type examCommand,
  type learnerInstructions,
} from "@proctara/contracts";
import { AccessError, apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { QuestionText } from "@/components/ui/question-text";
import { Card } from "@/components/ui/card";
import { date } from "../assignments/shared";

type Result = z.infer<typeof examResponse>;
type Active = Extract<Result, { state: "active" }>;
export type Session = {
  camera?: ExamCamera;
  userId: string;
  clientId: string;
  item: z.infer<typeof learnerInstructions>;
  result: Active;
};
export async function send(
  org: string,
  id: string,
  input: z.infer<typeof examCommand>,
) {
  return examResponse.parse(
    await apiRequest(
      "assignments/mine/" + id + "/attempts",
      "POST",
      input,
      org,
      AbortSignal.timeout(12000),
    ),
  );
}
export function Receipt({ value }: { value: Exclude<Result, Active> }) {
  return (
    <div className="grid gap-2 rounded-xl bg-muted/60 p-5 text-sm">
      <CheckCircle2 className="text-primary" size={26} />
      <h2>Submission received</h2>
      <p>
        Attempt {value.number} · {date(value.finishedAt)}
      </p>
      <p>
        {value.outcome === "manual"
          ? "Submitted by you."
          : value.outcome === "expired"
            ? "Time expired. Saved answers submitted automatically."
            : "Your instructor closed this assignment. Saved answers submitted automatically."}{" "}
        {value.release === "released"
          ? "Your result is available in Results."
          : value.grading === "complete"
            ? "Grading complete. Awaiting result release."
            : "Grading pending."}
      </p>
      <p className="font-mono text-xs wrap-anywhere text-muted-foreground">
        {value.id}
      </p>
    </div>
  );
}
function seconds(r: Active) {
  return Math.ceil((Date.parse(r.deadline) - Date.parse(r.serverTime)) / 1000);
}
function clock(s: number) {
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}
function Answer({
  question: q,
  value,
  onChange,
}: {
  question: Active["question"];
  value: Active["answer"];
  onChange: (value: Active["answer"]) => void;
}) {
  if (typeof value === "string") {
    const props = {
      "aria-label": "Your answer",
      autoComplete: "off",
      value,
      className:
        "w-full rounded-lg border border-border bg-background p-3 text-base focus-visible:outline-primary",
      placeholder: "Type your answer",
    };
    return q.type === "gap" ? (
      <input
        {...props}
        maxLength={1000}
        onChange={(e) => onChange(e.target.value)}
      />
    ) : (
      <textarea
        {...props}
        rows={8}
        maxLength={10000}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        {q.multiple ? "Select all that apply" : "Select one answer"}
      </p>
      {q.options.map((label, i) => (
        <label
          key={i}
          className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-4 hover:bg-muted/60 has-checked:border-primary has-checked:bg-primary/5"
        >
          <input
            className="size-4 shrink-0 accent-primary"
            type={q.multiple ? "checkbox" : "radio"}
            name="response"
            checked={value.includes(i)}
            onChange={(e) =>
              onChange(
                q.multiple
                  ? e.target.checked
                    ? [...value, i]
                    : value.filter((v) => v !== i)
                  : [i],
              )
            }
          />
          <span className="wrap-anywhere">{label}</span>
        </label>
      ))}
      {!q.required && !!value.length && (
        <Button variant="ghost" onClick={() => onChange([])}>
          Clear answer
        </Button>
      )}
    </div>
  );
}

export function Exam({
  initial,
  organizationId,
  onAccessLost,
  onExit,
}: {
  initial: Session;
  organizationId: string;
  onAccessLost: () => void;
  onExit: () => void;
}) {
  const { item, clientId } = initial;
  const [r, update] = useState(initial.result);
  const [finished, finish] = useState<Exclude<Result, Active> | null>(null);
  const [draft, change] = useState(r.answer);
  const [busy, setBusy] = useState("");
  const [error, report] = useState("");
  const [confirm, review] = useState(false);
  const [awaitingReceipt, setAwaitingReceipt] = useState(false);
  const [left, tick] = useState(seconds(r));
  const [offline, disconnected] = useState(false);
  const lock = useRef(false);
  const upload = useRef<AbortController | null>(null);
  const [outsideFullscreen, setBlocked] = useState(
    () =>
      item.browserControls.includes("fullscreen") &&
      !document.fullscreenElement,
  );
  function clipboard(event: React.ClipboardEvent) {
    if (!finished && item.browserControls.includes("clipboard"))
      event.preventDefault();
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const exitDialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // A lost response can hide a committed edit even if the learner has
  // already typed the previous value again. Reconcile before moving on.
  const [saveUnconfirmed, setSaveUnconfirmed] = useState(false);
  const dirty =
    saveUnconfirmed || JSON.stringify(draft) !== JSON.stringify(r.answer);
  const forward = item.navigation === "forward";
  const marked = r.flagged.includes(r.position);
  const last = r.position === r.total - 1;
  const disabled = offline || !!busy || dirty || left === 0;
  const pendingFile = r.files.some((f) => !f.attached);
  const blocked = outsideFullscreen || disabled || pendingFile;
  useEffect(() => {
    dialog.current?.showModal();
    return () => upload.current?.abort();
  }, []);
  useEffect(() => {
    heading.current?.focus();
  }, [r.position, confirm, finished]);
  useEffect(() => {
    if (
      finished ||
      (!dirty && busy !== "save" && busy !== "reserve" && !pendingFile)
    )
      return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, finished, busy, pendingFile]);
  async function request(
    action: "read" | "save" | "move" | "submit" | "flag" | FileAction,
    position = r.position,
  ) {
    if (lock.current || finished) return;
    if (action === "submit" && initial.camera) {
      // A lost response may hide a committed submission. Only an active
      // response can make reconnecting the camera available again.
      setAwaitingReceipt(true);
      initial.camera.stop();
    }
    lock.current = true;
    if (action === "save") setSaveUnconfirmed(true);
    setBusy(typeof action === "string" ? action : action.action);
    try {
      const base = {
        clientId,
        number: r.number,
        revision: r.revision,
        expectedUserId: initial.userId,
      };
      let next: Result;
      if (typeof action === "string") {
        next = await send(
          organizationId,
          item.id,
          action === "save"
            ? { ...base, action, position, answer: draft }
            : action === "flag"
              ? { ...base, action, position, flagged: !marked }
              : action === "move"
                ? { ...base, action, position }
                : { ...base, action },
        );
      } else if (action.action === "reserve") {
        const { file } = action;
        const controller = new AbortController();
        upload.current = controller;
        next = await send(organizationId, item.id, {
          ...base,
          position,
          action: "reserve",
          file: examUpload.parse({
            fileName: file.name,
            contentType: file.type,
            bytes: file.size,
          }),
        });
        if (next.state === "active") {
          update(next);
          if (!next.upload) throw Error("Upload reservation unavailable.");
          await transfer(next.upload.url, file, controller.signal);
          controller.signal.throwIfAborted();
          next = await send(organizationId, item.id, {
            ...base,
            revision: next.revision,
            position,
            action: "scan",
            assetId: next.upload.id,
          });
        }
      } else
        next = await send(organizationId, item.id, {
          ...base,
          position,
          ...action,
        });
      if (next.state === "submitted") {
        initial.camera?.stop();
        if (
          item.browserControls.includes("fullscreen") &&
          document.fullscreenElement
        )
          void document.exitFullscreen().catch(() => {});
        finish(next);
        return;
      }
      if (next.position !== r.position) {
        change(next.answer);
        review(false);
      }
      update(next);
      setSaveUnconfirmed(false);
      setAwaitingReceipt(false);
      tick(seconds(next));
      report("");
    } catch (e) {
      if (e instanceof AccessError) {
        initial.camera?.stop();
        return onAccessLost();
      }
      report(e instanceof Error ? e.message : "Connection failed.");
    } finally {
      upload.current = null;
      lock.current = false;
      setBusy("");
    }
  }
  const sync = useEffectEvent((reconcile = false) => {
    if (navigator.onLine)
      void request(!reconcile && !error && dirty && left > 0 ? "save" : "read");
  });
  useEffect(() => {
    if (!dirty || finished || busy || error) return;
    const timeout = setTimeout(() => sync(), 350);
    return () => clearTimeout(timeout);
  }, [dirty, draft, finished, busy, error]);
  useEffect(() => {
    if (finished) return;
    const start = performance.now();
    let checkedExpiry = false;
    function reconcileClock() {
      const remaining = Math.max(
        0,
        seconds(r) - Math.floor((performance.now() - start) / 1000),
      );
      if (!remaining) initial.camera?.stop();
      tick(remaining);
      return remaining;
    }
    const timer = setInterval(() => {
      const remaining = reconcileClock();
      if (
        remaining
          ? remaining %
              (r.files.some((f) => f.state === "scanning") ? 3 : 15) ===
            0
          : !checkedExpiry ||
            Math.floor((performance.now() - start) / 1000) % 5 === 0
      )
        sync(!remaining);
      if (!remaining) checkedExpiry = true;
    }, 1000);
    function reconnect() {
      disconnected(!navigator.onLine);
      // A suspended tab can miss a deadline, extension or finalization.
      // Refresh authority first. Autosave will pick up an eligible draft.
      if (!document.hidden) {
        reconcileClock();
        sync(true);
      }
    }
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", reconnect);
    document.addEventListener("visibilitychange", reconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", reconnect);
      document.removeEventListener("visibilitychange", reconnect);
    };
  }, [r, finished, initial.camera]);
  return (
    <dialog
      ref={dialog}
      onPaste={clipboard}
      onCut={clipboard}
      onCopy={clipboard}
      aria-label="Assessment"
      onCancel={(event) => {
        // Escape can dismiss the exit prompt without dismissing the exam.
        if (event.target === event.currentTarget) event.preventDefault();
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-auto bg-background text-foreground"
    >
      {!finished && item.security !== "standard" && (
        <BrowserMonitor
          session={initial}
          organizationId={organizationId}
          blocked={outsideFullscreen}
          setBlocked={setBlocked}
        />
      )}
      {!finished && initial.camera && item.capturePolicy && (
        <CameraMonitor
          onAccessLost={onAccessLost}
          camera={initial.camera}
          session={initial}
          organizationId={organizationId}
          suspended={left <= 0 || awaitingReceipt}
          interval={item.capturePolicy.intervalSeconds}
        />
      )}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-primary">
              Proctara · Attempt {r.number}
            </p>
            <h1 className="mt-1 truncate text-base font-semibold">
              {item.title}
            </h1>
          </div>
          {!finished && (
            <span
              role="timer"
              className="flex shrink-0 items-center gap-2 rounded-lg bg-muted px-3 py-2 font-semibold tabular-nums"
            >
              <Clock3 size={16} />
              {clock(left)}
            </span>
          )}
        </div>
      </header>
      <div className="mx-auto grid max-w-3xl gap-5 px-4 py-7 sm:py-14">
        {finished ? (
          <>
            <Receipt value={finished} />
            {dirty && (
              <p role="alert">
                Your last edit was unconfirmed. Only saved answers count.
              </p>
            )}
            <Button variant="primary" onClick={() => location.reload()}>
              Return to instructions
            </Button>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
              <span>
                Question {r.position + 1} of {r.total}
              </span>
              {!forward && !confirm ? (
                <Button
                  aria-pressed={marked}
                  disabled={blocked}
                  variant={marked ? "secondary" : "ghost"}
                  className="px-2"
                  onClick={() => request("flag")}
                >
                  <Flag
                    size={16}
                    aria-hidden
                    className={marked ? "fill-primary text-primary" : ""}
                  />
                  {busy === "flag"
                    ? "Updating…"
                    : marked
                      ? "Remove flag"
                      : "Flag for review"}
                </Button>
              ) : (
                <span>{r.answered.length} answered</span>
              )}
            </div>
            <progress
              className="h-1.5 w-full appearance-none overflow-hidden rounded-full bg-muted [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
              aria-label="Answers saved"
              value={r.answered.length}
              max={r.total}
            />
            <QuestionNavigator
              key={String(confirm)}
              state={r}
              forward={forward}
              reviewing={confirm}
              blocked={blocked}
              jump={(i) => {
                if (i === r.position) review(false);
                else void request("move", i);
              }}
            />
            {offline && (
              <p role="alert" className="rounded-lg bg-muted p-3 text-sm">
                {left > 0
                  ? "Offline. Keep this page open and reconnect before time runs out to save changes."
                  : "Offline. Reconnect to check the deadline. Only confirmed answers count."}
              </p>
            )}
            <Card className="grid gap-6 sm:p-8">
              <h2
                ref={heading}
                tabIndex={-1}
                className="text-xl leading-relaxed font-semibold whitespace-pre-wrap wrap-anywhere outline-none"
              >
                {confirm ? (
                  "Submit your exam?"
                ) : (
                  <QuestionText prompt={r.question.prompt} />
                )}
              </h2>
              {confirm ? (
                <p>
                  {r.missingRequired.length ? (
                    "Complete the required questions before submitting. Use the question list above to return to them."
                  ) : (
                    <>
                      {r.total - r.answered.length} unanswered.{" "}
                      {r.flagged.length > 0 &&
                        "You still have flagged questions. "}
                      You cannot change your answers after submitting.
                    </>
                  )}
                </p>
              ) : (
                <fieldset
                  className="min-w-0"
                  disabled={outsideFullscreen || !left || busy === "move"}
                >
                  <legend className="mb-3 text-xs font-semibold text-primary">
                    {r.question.required ? "Required" : "Optional"}
                  </legend>
                  {r.question.image && (
                    <Illustration
                      key={r.position}
                      image={r.question.image}
                      retry={() => request("read")}
                    />
                  )}
                  {r.question.type === "file" ? (
                    <FileAnswer
                      key={r.position}
                      state={r}
                      disabled={disabled}
                      run={request}
                      busy={busy}
                    />
                  ) : (
                    <Answer
                      question={r.question}
                      value={draft}
                      onChange={change}
                    />
                  )}
                </fieldset>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
                <span role="status" className="text-sm text-muted-foreground">
                  {!left
                    ? "Checking deadline…"
                    : pendingFile
                      ? "Upload not attached"
                      : dirty
                        ? error || offline
                          ? "Unsaved changes"
                          : busy === "save"
                            ? "Saving…"
                            : "Save pending"
                        : r.answered.includes(r.position)
                          ? "Answer saved"
                          : "No answer"}
                </span>
                <div className="flex flex-wrap gap-2">
                  {confirm ? (
                    <>
                      <Button disabled={!!busy} onClick={() => review(false)}>
                        Keep working
                      </Button>
                      <Button
                        disabled={blocked || r.missingRequired.length > 0}
                        variant="primary"
                        onClick={() => request("submit")}
                      >
                        Confirm submission
                      </Button>
                    </>
                  ) : (
                    <>
                      {!forward && r.position > 0 && (
                        <Button
                          disabled={blocked}
                          onClick={() => request("move", r.position - 1)}
                        >
                          <ArrowLeft size={16} />
                          Previous
                        </Button>
                      )}
                      <Button
                        variant="primary"
                        disabled={
                          blocked ||
                          ((last || forward) &&
                            r.question.required &&
                            !r.answered.includes(r.position))
                        }
                        onClick={() =>
                          last ? review(true) : request("move", r.position + 1)
                        }
                      >
                        {last ? "Submit exam" : "Next question"}
                        <ArrowRight size={16} />
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {error && !offline && (
                <div role="alert" className="grid gap-2 text-sm">
                  <p>{error}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button disabled={!!busy} onClick={() => request("read")}>
                      Retry
                    </Button>
                  </div>
                </div>
              )}
            </Card>
            {(item.instructions || item.assessmentInstructions) && (
              <details className="rounded-xl border border-border bg-card px-4 text-sm">
                <summary className="cursor-pointer py-3 font-medium">
                  Exam instructions
                </summary>
                {[...new Set([item.instructions, item.assessmentInstructions])]
                  .filter(Boolean)
                  .map((value) => (
                    <p
                      className="mb-4 whitespace-pre-wrap wrap-anywhere"
                      key={value}
                    >
                      {value}
                    </p>
                  ))}
              </details>
            )}
            <p className="text-center text-xs text-muted-foreground">
              {forward ? "Forward only · " : ""}Only saved answers are submitted
              when time runs out.
            </p>
            <Button
              variant="ghost"
              className="mx-auto flex"
              disabled={!!busy}
              onClick={() => exitDialog.current?.showModal()}
            >
              Exit exam
            </Button>
            <dialog
              ref={exitDialog}
              aria-labelledby="exit-title"
              aria-describedby="exit-details"
              className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-2xl border border-border bg-card p-6 text-foreground shadow-xl backdrop:bg-black/50"
            >
              <h2 id="exit-title">Exit without submitting?</h2>
              <p
                id="exit-details"
                className="mt-2 text-sm leading-6 text-muted-foreground"
              >
                The timer keeps running. Resume from instructions before the
                deadline. Only saved answers count.
                {dirty && " Unconfirmed edits may be lost."}
                {pendingFile && " Unattached files do not count as answers."}
              </p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <Button onClick={() => exitDialog.current?.close()}>
                  Keep working
                </Button>
                <Button variant="danger" disabled={!!busy} onClick={onExit}>
                  Exit without submitting
                </Button>
              </div>
              {offline && <p role="status">Reconnect to resume your exam.</p>}
            </dialog>
          </>
        )}
      </div>
    </dialog>
  );
}
