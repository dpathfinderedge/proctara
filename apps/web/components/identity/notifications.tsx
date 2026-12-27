"use client";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Bell, Check } from "lucide-react";
import Link from "next/link";
import { io } from "socket.io-client";
import { noticePage, noticeCount } from "@proctara/contracts";
import { apiRequest, contextChannel } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { toolsRow } from "@/components/ui/styles";

const NoticeWorkspace = createContext<string | null>(null);
const key = (userId: string, organizationId: string | null) => [
  "notices",
  userId,
  organizationId,
];
export function NoticeProvider({
  userId,
  organizationId,
  children,
}: {
  userId: string;
  organizationId: string | null;
  children: ReactNode;
}) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { gcTime: 0, retry: false, refetchInterval: 30000 },
        },
      }),
  );
  useEffect(() => {
    const socket = io({
      path: "/api/live",
      addTrailingSlash: false,
      forceNew: true,
      transports: ["websocket"],
      auth: { userId, organizationId, feed: "notices" },
      query: { feed: "notices" },
      autoConnect: false,
      reconnectionDelayMax: 15000,
    });
    const refresh = () =>
      void client.invalidateQueries({ queryKey: key(userId, organizationId) });
    const recheck = () =>
      void client.resetQueries({ queryKey: key(userId, organizationId) });
    socket.on("connect", refresh);
    socket.on("notices:changed", refresh);
    socket.on("disconnect", (reason) => {
      if (reason === "io server disconnect") recheck();
    });
    socket.on("connect_error", () => {
      if (!socket.active) recheck();
    });
    const channel =
      typeof BroadcastChannel === "undefined"
        ? null
        : new BroadcastChannel(contextChannel);
    if (channel)
      channel.onmessage = () => {
        socket.disconnect();
        recheck();
      };
    socket.connect();
    return () => {
      channel?.close();
      socket.removeAllListeners();
      socket.disconnect();
      client.clear();
    };
  }, [client, userId, organizationId]);
  return (
    <NoticeWorkspace.Provider value={organizationId}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </NoticeWorkspace.Provider>
  );
}

function own<T extends { userId: string }>(data: T, userId: string) {
  if (data.userId !== userId)
    throw Error("Your account changed. Reload this page.");
  return data;
}

export function NoticeBell({ userId }: { userId: string }) {
  const organizationId = useContext(NoticeWorkspace);
  const query = useQuery({
    queryKey: [...key(userId, organizationId), "count"],
    queryFn: async ({ signal }) =>
      own(
        noticeCount.parse(
          await apiRequest(
            "identity/notices/count",
            "GET",
            undefined,
            organizationId ?? undefined,
            signal,
          ),
        ),
        userId,
      ),
  });
  const unread = query.error ? undefined : query.data?.unread;
  return (
    <Link
      href="/account#notifications"
      aria-label={
        unread === undefined
          ? "Notifications"
          : "Notifications, " + unread + " unread"
      }
      className="relative grid size-10 shrink-0 place-items-center rounded-lg hover:bg-accent"
    >
      <Bell size={19} aria-hidden />
      {!!unread && (
        <span className="absolute -right-1 top-0 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}

export function Inbox({ userId }: { userId: string }) {
  const organizationId = useContext(NoticeWorkspace);
  const client = useQueryClient();
  const [after, page] = useState<string | null>(null);
  const [unread, filter] = useState(false);
  const params = new URLSearchParams();
  if (after) params.set("after", after);
  if (unread) params.set("unread", "true");
  const query = useQuery({
    queryKey: [...key(userId, organizationId), "page", after, unread],
    queryFn: async ({ signal }) =>
      own(
        noticePage.parse(
          await apiRequest(
            "identity/notices?" + params,
            "GET",
            undefined,
            organizationId ?? undefined,
            signal,
          ),
        ),
        userId,
      ),
  });
  const read = useMutation({
    mutationFn: (id: string) =>
      apiRequest(
        "identity/notices/" + id + "/read",
        "POST",
        {},
        organizationId ?? undefined,
      ),
    onSuccess: () =>
      client.invalidateQueries({ queryKey: key(userId, organizationId) }),
  });
  const data = query.data;
  return (
    <section
      id="notifications"
      aria-labelledby="notice-title"
      className="mb-5 grid scroll-mt-6 gap-4 border-b border-border pb-5 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="notice-title">Notifications</h2>
        {data && !query.error && (
          <span
            role="status"
            className="rounded-md bg-primary/10 px-2 py-1 text-xs font-semibold text-primary"
          >
            {data.unread} unread
          </span>
        )}
      </div>
      <label className="flex min-h-10 items-center gap-2">
        <input
          type="checkbox"
          checked={unread}
          onChange={(e) => {
            filter(e.target.checked);
            page(null);
          }}
        />
        Unread only
      </label>
      {query.error ? (
        <div role="alert">
          Notifications unavailable.{" "}
          <Button onClick={() => void query.refetch()}>Retry</Button>
        </div>
      ) : !data ? (
        <p role="status">Loading notifications…</p>
      ) : (
        <>
          {!data.items.length && (
            <p>
              {after
                ? "No older notifications."
                : unread
                  ? "No unread notifications."
                  : "No notifications."}
            </p>
          )}
          <ul className="divide-y divide-border">
            {data.items.map((n) => (
              <li
                key={n.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0 flex-1 basis-64 space-y-1">
                  <div
                    className={
                      n.readAt
                        ? "whitespace-pre-wrap wrap-anywhere text-muted-foreground"
                        : "whitespace-pre-wrap font-semibold wrap-anywhere"
                    }
                  >
                    {n.message}
                  </div>
                  <time
                    dateTime={n.createdAt}
                    className="text-xs text-muted-foreground"
                  >
                    {new Date(n.createdAt).toLocaleString()}
                  </time>
                  {n.target === "billing" && (
                    <Link
                      href="/workspace/billing"
                      className="ml-3 inline-flex min-h-6 items-center text-xs font-semibold text-primary underline-offset-4 hover:underline"
                    >
                      View billing
                    </Link>
                  )}
                </div>
                {n.readAt ? (
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Check size={14} />
                    Read
                  </span>
                ) : (
                  <Button
                    disabled={read.isPending}
                    onClick={() => read.mutate(n.id)}
                  >
                    Mark read
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {read.error && (
            <p role="alert">
              Could not mark the notification read. Please try again.
            </p>
          )}
          <div className={toolsRow}>
            {after && (
              <Button onClick={() => page(null)}>Newest notifications</Button>
            )}
            {data.next && (
              <Button onClick={() => page(data.next)}>
                Older notifications
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
