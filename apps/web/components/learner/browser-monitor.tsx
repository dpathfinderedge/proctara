import { useState, useEffect } from "react";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import type { Session } from "./exam";

export function BrowserMonitor({
  session,
  organizationId,
  blocked,
  setBlocked,
}: {
  session: Session;
  organizationId: string;
  blocked: boolean;
  setBlocked: (value: boolean) => void;
}) {
  const [failed, fail] = useState(false);
  const { item, result, userId, clientId } = session;
  const fullscreen = item.browserControls.includes("fullscreen");
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const last = new Map<string, number>();
    async function report(kind: "blur" | "hidden" | "fullscreenExit") {
      const key = kind === "fullscreenExit" ? kind : "focus";
      const now = performance.now();
      if (now - (last.get(key) ?? -Infinity) < 5000) return;
      last.set(key, now);
      try {
        await apiRequest(
          "assignments/mine/" + item.id + "/signals",
          "POST",
          { expectedUserId: userId, clientId, attemptId: result.id, kind },
          organizationId,
          AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        );
      } catch {
        if (!controller.signal.aborted) fail(true);
      }
    }
    if (item.browserControls.includes("focus")) {
      window.addEventListener("blur", () => void report("blur"), options);
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.hidden) void report("hidden");
        },
        options,
      );
    }
    function change() {
      const exited = !document.fullscreenElement;
      setBlocked(exited);
      if (exited) void report("fullscreenExit");
    }
    if (fullscreen) {
      document.addEventListener("fullscreenchange", change, options);
      change();
    }
    return () => {
      controller.abort();
    };
  }, [
    clientId,
    item,
    organizationId,
    result.id,
    userId,
    fullscreen,
    setBlocked,
  ]);
  return (
    <div className="border-b border-border bg-muted/50 px-5 py-2 text-sm">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
        <strong>Browser proctoring active</strong>
        {item.browserControls.includes("clipboard") && (
          <span>Copy, cut and paste disabled</span>
        )}
        {failed && (
          <span role="status">
            A browser signal could not be sent. Answer saves are shown
            separately.
          </span>
        )}
        {blocked && (
          <>
            <span role="alert">
              Return to fullscreen to answer. Your timer is running.
            </span>
            <Button
              onClick={() =>
                void document.documentElement
                  .requestFullscreen()
                  .catch(() => setBlocked(true))
              }
            >
              Return to fullscreen
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
