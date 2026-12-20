import { ExamCamera } from "./camera";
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
  started,
}: Scope & {
  id: string;
  started: boolean;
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
    if (cancel.current) return;
    const camera = new ExamCamera();
    report("");
    setChecking(true);
    cancel.current = () => camera.stop();
    try {
      await camera.open();
      report("Camera check passed. Camera stopped.");
    } catch (error) {
      report(error instanceof Error ? error.message : "Camera unavailable.");
    } finally {
      camera.stop();
      cancel.current = null;
      setChecking(false);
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
        Check camera briefly opens the camera on this device and stops after
        testing the video. No images are saved or sent. No microphone or screen
        access. This check uses no attempt.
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
      {!started && (
        <>
          {" "}
          <p>
            Before your first attempt you can request a browser-only exam
            without sharing a reason or using your camera. Your instructor
            decides before you start.
          </p>
          {status === "declined" ? (
            <p role="status">
              Request declined. Contact your instructor to arrange another
              option.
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
        </>
      )}{" "}
    </section>
  );
}
