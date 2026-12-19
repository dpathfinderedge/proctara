import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Camera } from "lucide-react";
import { alternativeResult, type cameraAlternative } from "@proctara/contracts";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { apiRequest } from "@/lib/identity";
import type { Scope } from "./assessments";

export function CameraReadiness({
  userId,
  organizationId,
  id,
  status,
}: Scope & {
  id: string;
  status: z.infer<typeof cameraAlternative> | undefined;
}) {
  const client = useQueryClient();
  const request = useMutation({
    mutationFn: async () =>
      alternativeResult.parse(
        await apiRequest(
          "assignments/mine/" + id + "/camera-requests",
          "POST",
          { expectedUserId: userId },
          organizationId,
        ),
      ),
    onSuccess: () =>
      client.invalidateQueries({
        queryKey: ["learner-instructions", organizationId, userId, id],
      }),
  });
  const [checking, setChecking] = useState(false);
  const [message, report] = useState("");
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => {
    const stop = () => cancel.current?.();
    const hide = () => {
      if (document.hidden) stop();
    };
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", hide);
    return () => {
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", hide);
      stop();
    };
  }, []);
  async function check() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      report("Use a current browser over HTTPS or request an alternative.");
      return;
    }
    if (cancel.current) return;
    report("");
    setChecking(true);
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    let stopped = false;
    let stream: MediaStream | undefined;
    function finish(text: string) {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
      cancel.current = null;
      report(text);
      setChecking(false);
    }
    const timer = setTimeout(
      () => finish("Camera check timed out. Check permission and try again."),
      20000,
    );
    cancel.current = () => finish("Camera check cancelled.");
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
      if (stopped) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState !== "live")
        return finish("No active camera. Connect a camera and try again.");
      track.onended = () =>
        finish("Camera disconnected. Reconnect and try again.");
      video.srcObject = stream;
      await video.play();
      if (stopped) return;
      const ready = () =>
        finish(
          video.videoWidth &&
            video.videoHeight &&
            track.readyState === "live" &&
            !track.muted
            ? "Camera check passed. Camera stopped."
            : "No usable video. Check your camera and try again.",
        );
      // Some devices start muted until the first video frame arrives.
      if (track.muted) track.onunmute = ready;
      else ready();
    } catch (error) {
      finish(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Camera access denied. Allow camera access in browser settings or request an alternative."
          : error instanceof DOMException && error.name === "NotFoundError"
            ? "No video device found. Connect a camera and try again."
            : error instanceof DOMException && error.name === "NotReadableError"
              ? "Camera is busy or blocked by the device. Close other camera apps and check system permissions."
              : stream
                ? "Camera opened but video playback failed. Try another browser."
                : "Camera unavailable. Connect a camera or close other apps using it and try again.",
      );
    }
  }
  return (
    <section
      aria-label="Camera readiness"
      className="grid gap-3 text-sm leading-6"
    >
      <strong className="flex items-center gap-2">
        <Camera size={17} aria-hidden />
        Local camera check
      </strong>
      <p>
        Only Check camera asks for permission. It briefly opens the camera on
        this device and stops after testing the video. No images are saved or
        sent. No microphone or screen access. This check uses no attempt.
      </p>
      {checking ? (
        <Button onClick={() => cancel.current?.()}>Cancel camera check</Button>
      ) : (
        <Button onClick={check}>Check camera</Button>
      )}
      <p role="status">
        {checking
          ? "Camera check in progress. Allow access in your browser."
          : message}
      </p>
      <p>
        Webcam exams are unavailable during this development test. You can
        request a browser-only exam without sharing a reason or using your
        camera. Your instructor decides before you start.
      </p>
      {status === "declined" ? (
        <p role="status">
          Request declined. Contact your instructor to arrange another option.
        </p>
      ) : status === "requested" || request.isSuccess ? (
        <p role="status">Request sent. Waiting for your instructor.</p>
      ) : (
        <Button
          variant="primary"
          disabled={request.isPending || checking}
          onClick={() => request.mutate()}
        >
          Request browser-only exam
        </Button>
      )}
      {request.error && <p role="alert">{request.error.message}</p>}
      <Button
        variant="ghost"
        onClick={() =>
          void client.invalidateQueries({
            queryKey: ["learner-instructions", organizationId, userId, id],
          })
        }
      >
        Refresh decision
      </Button>
    </section>
  );
}
