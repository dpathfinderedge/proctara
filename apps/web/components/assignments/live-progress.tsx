import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { io } from "socket.io-client";
import { contextChannel } from "@/lib/identity";
import type { Scope } from "./picker";

export function LiveProgress({
  userId,
  organizationId,
  assignmentId,
}: Scope & { assignmentId: string }) {
  const client = useQueryClient();
  const [live, setLive] = useState(false);
  useEffect(() => {
    const queryKey = ["assignments", organizationId, userId, assignmentId];
    const socket = io({
      path: "/api/live",
      addTrailingSlash: false,
      transports: ["websocket"],
      auth: { organizationId, userId, assignmentId },
      autoConnect: false,
      reconnectionDelayMax: 15000,
    });
    const refresh = () => {
      void client.invalidateQueries({ queryKey });
    };
    socket.on("connect", () => {
      setLive(true);
      refresh();
    });
    socket.on("progress:changed", refresh);
    socket.on("disconnect", (reason) => {
      setLive(false);
      // Drop the previous roster immediately while REST rechecks access.
      if (reason === "io server disconnect")
        void client.resetQueries({ queryKey });
    });
    socket.on("connect_error", () => {
      setLive(false);
      if (!socket.active) refresh();
    });
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(contextChannel);
    if (channel)
      channel.onmessage = () => {
        socket.disconnect();
        client.clear();
        location.reload();
      };
    socket.connect();
    return () => {
      channel?.close();
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [client, userId, organizationId, assignmentId]);
  return (
    <p role="status" className="flex items-center gap-2 text-sm font-medium">
      <span
        aria-hidden
        className={
          live
            ? "size-2 rounded-full bg-primary"
            : "size-2 rounded-full bg-muted-foreground"
        }
      />
      {live ? "Live updates connected" : "Periodic updates"}
    </p>
  );
}
