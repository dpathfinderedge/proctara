import { useEffect, useEffectEvent, useState } from "react";
import { Camera, CameraOff } from "lucide-react";
import { evidenceUpload } from "@proctara/contracts";
import { AccessError, RetryAfterError, apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import type { ExamCamera } from "./camera";
import type { Session } from "./exam";

export function CameraMonitor({
  camera,
  onAccessLost,
  session,
  organizationId,
  suspended,
  interval,
}: {
  camera: ExamCamera;
  onAccessLost: () => void;
  session: Session;
  organizationId: string;
  suspended: boolean;
  interval: number;
}) {
  const revoke = useEffectEvent(onAccessLost);
  const [generation, restart] = useState(0);
  const [paused, pause] = useState(false);
  const [opening, wait] = useState(false);
  const [notice, report] = useState("");
  useEffect(() => {
    if (suspended) {
      camera.stop();
      return;
    }
    const controller = new AbortController();
    const life = controller.signal;
    const { userId, clientId, result, item } = session;
    const scope = { expectedUserId: userId, attemptId: result.id, clientId };
    const path = "assignments/mine/" + item.id;
    const stream = camera.signal;
    const track = camera.track;
    let timer: ReturnType<typeof setTimeout>;
    function stopped() {
      clearTimeout(timer);
      pause(true);
    }
    function interrupt() {
      if (life.aborted || stream.aborted) return;
      camera.stop();
      report(
        "Camera interrupted. Check your device and reconnect. The timer continues.",
      );
      void apiRequest(
        path + "/signals",
        "POST",
        { ...scope, kind: "cameraInterrupted" },
        organizationId,
        AbortSignal.timeout(8000),
      ).catch(() => {
        if (!life.aborted)
          report(
            "Camera interrupted. Could not report the interruption. Reconnect and contact your instructor.",
          );
      });
    }
    async function capture() {
      if (life.aborted || stream.aborted) return;
      let nextSeconds = interval;
      try {
        if (!camera.available()) return interrupt();
        if (document.hidden || !navigator.onLine) {
          report(
            "Still skipped. Stay in this tab and online for the next check.",
          );
          return;
        }
        const signal = AbortSignal.any([
          life,
          stream,
          AbortSignal.timeout(20000),
        ]);
        const image = await camera.still();
        signal.throwIfAborted();
        async function command(data: Record<string, unknown>) {
          return evidenceUpload.parse(
            await apiRequest(
              path + "/evidence",
              "POST",
              { ...scope, ...data },
              organizationId,
              signal,
            ),
          );
        }
        const grant = await command({
          action: "reserve",
          contentType: image.type,
          bytes: image.size,
        });
        if (!("url" in grant)) throw Error("Upload unavailable");
        const response = await fetch(grant.url, {
          method: "PUT",
          body: image,
          signal,
          credentials: "omit",
          referrerPolicy: "no-referrer",
          redirect: "error",
        });
        if (!response.ok) throw Error("Upload unavailable");
        const receipt = await command({ action: "submit", assetId: grant.id });
        if (!("submitted" in receipt)) throw Error("Unconfirmed");
        report("Last still sent for validation.");
      } catch (error) {
        if (life.aborted || stream.aborted) return;
        if (
          error instanceof RetryAfterError &&
          error.code === "EVIDENCE_INTERVAL" &&
          error.seconds <= interval
        ) {
          // Discard this frame. A fresh capture rechecks visibility and camera access.
          nextSeconds = error.seconds;
          report("Waiting for the next scheduled still.");
          return;
        }
        if (error instanceof AccessError) {
          camera.stop();
          revoke();
          return;
        }
        report(
          "Still unconfirmed. Check your connection. Another check will run automatically.",
        );
      } finally {
        if (!life.aborted && !stream.aborted)
          timer = setTimeout(capture, nextSeconds * 1000);
      }
    }
    stream.addEventListener("abort", stopped, { signal: life });
    track?.addEventListener("mute", interrupt, { signal: life });
    track?.addEventListener("ended", interrupt, { signal: life });
    if (stream.aborted) stopped();
    else if (!camera.available()) interrupt();
    else timer = setTimeout(capture, 3000);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [camera, session, organizationId, generation, suspended, interval]);
  async function reconnect() {
    wait(true);
    try {
      await camera.open();
      report("");
      pause(false);
      restart((value) => value + 1);
    } catch {
      report("Camera unavailable. Check browser permissions and retry.");
    } finally {
      wait(false);
    }
  }
  if (suspended) return null;
  return (
    <div className="sticky top-0 z-10 border-b border-border bg-card px-5 py-2 text-sm shadow-sm">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-1">
        <strong className="flex items-center gap-2">
          {paused ? (
            <CameraOff size={16} aria-hidden />
          ) : (
            <Camera className="text-primary" size={16} aria-hidden />
          )}
          {paused
            ? "Camera stopped"
            : "Camera on · Stills every " + interval + "s"}
        </strong>
        <span role="status" className="text-muted-foreground">
          {notice}
        </span>
        {paused && (
          <Button disabled={opening} onClick={reconnect}>
            {opening ? "Opening camera…" : "Reconnect camera"}
          </Button>
        )}
      </div>
    </div>
  );
}
