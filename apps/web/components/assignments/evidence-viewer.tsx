import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { evidenceGrant } from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";

export function EvidenceViewer({
  organizationId,
  assignmentId,
  signalId,
  expiresAt,
}: {
  organizationId: string;
  assignmentId: string;
  signalId: string;
  expiresAt: string;
}) {
  const [url, show] = useState("");
  const [pending, wait] = useState(false);
  const [failed, fail] = useState(false);
  const request = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function close() {
    request.current?.abort();
    clearTimeout(timer.current);
    show("");
    wait(false);
  }
  useEffect(() => {
    function hide() {
      if (document.hidden) close();
    }
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", close);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", close);
      close();
    };
  }, []);
  async function open() {
    close();
    fail(false);
    wait(true);
    const controller = new AbortController();
    request.current = controller;
    const started = performance.now();
    try {
      const grant = evidenceGrant.parse(
        await apiRequest(
          "assignments/" + assignmentId + "/evidence-access",
          "POST",
          { signalId },
          organizationId,
          AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        ),
      );
      if (controller.signal.aborted) return;
      const remaining = grant.seconds * 1000 - (performance.now() - started);
      if (remaining <= 0) throw Error("Expired");
      show(grant.url);
      timer.current = setTimeout(close, remaining);
    } catch {
      if (!controller.signal.aborted) fail(true);
    } finally {
      if (!controller.signal.aborted) wait(false);
    }
  }
  return (
    <div className="my-2 grid gap-2 rounded-lg border border-border p-3">
      <p className="flex items-center gap-2 text-xs">
        <ShieldCheck aria-hidden size={16} />
        Private · Access logged · Expires {new Date(expiresAt).toLocaleString()}
      </p>
      {url && (
        <img
          src={url}
          alt="Private still from this attempt"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => {
            close();
            fail(true);
          }}
          className="mx-auto max-h-80 max-w-full rounded-lg object-contain"
        />
      )}
      {failed && (
        <p role="alert">
          Image unavailable. Refresh the timeline to check access and expiry.
        </p>
      )}
      <Button
        className="justify-self-start"
        disabled={pending}
        onClick={url ? close : open}
      >
        {pending
          ? "Checking access…"
          : url
            ? "Hide image"
            : "View private still"}
      </Button>
    </div>
  );
}
