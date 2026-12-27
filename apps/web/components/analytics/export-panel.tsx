"use client";
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  exportDownload,
  exportList,
  exportRequest,
  exportStatus,
} from "@proctara/contracts";
import {
  Download,
  ChevronDown,
  FileDown,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";
import { command } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { control } from "@/components/ui/styles";

type Props = {
  userId: string;
  organizationId: string;
  source: "performance" | "audit";
  filters: Record<string, string | number>;
};
const issues = {
  access: "Your access changed. Check your workspace and plan.",
  limit:
    "Report too large. Narrow your filters or choose a spreadsheet for longer lists.",
  unavailable: "We couldn’t prepare this file. Try creating the report again.",
};
const path = "organization/exports";
export function ExportPanel({
  userId,
  organizationId,
  source,
  filters,
}: Props) {
  const [expanded, toggle] = useState(false);
  const form = useForm<{ format: string }>({
    defaultValues: { format: "csv" },
  });
  const list = useQuery({
    queryKey: ["exports", organizationId, userId, source],
    gcTime: 0,
    retry: false,
    queryFn: async () =>
      exportList.parse(
        await command(
          path + "?source=" + source,
          "GET",
          undefined,
          organizationId,
        ),
      ),
    refetchInterval: (query) => {
      const items = query.state.data?.items;
      if (!expanded || !items?.length || query.state.error) return false;
      if (items.some((r) => r.state === "queued" || r.state === "processing"))
        return 2000;
      const expiry = Math.min(...items.map((r) => Date.parse(r.expiresAt)));
      return Math.max(30000, expiry - Date.now() + 1000);
    },
  });
  // A successful POST can lose its response. Reuse the key only while the
  // same request is unconfirmed in this panel, never across workspaces.
  const pending = useRef<{ selection: string; key: string } | null>(null);
  const request = useMutation({
    mutationFn: async (format: string) => {
      const parsed = exportRequest.safeParse({
        requestKey: crypto.randomUUID(),
        input: { source, format, filters },
      });
      if (!parsed.success)
        throw Error("Check the applied filters before exporting.");
      const selection = JSON.stringify([
        userId,
        organizationId,
        parsed.data.input,
      ]);
      if (pending.current?.selection !== selection)
        pending.current = { selection, key: parsed.data.requestKey };
      const requestKey = pending.current.key;
      exportStatus.parse(
        await command(
          path,
          "POST",
          { ...parsed.data, requestKey },
          organizationId,
        ),
      );
      if (pending.current?.key === requestKey) pending.current = null;
    },
    onSuccess: () => list.refetch(),
  });
  const download = useMutation({
    mutationFn: async (id: string) => {
      const { url } = exportDownload.parse(
        await command(
          path + "/" + id + "/download",
          "POST",
          {},
          organizationId,
        ),
      );
      const link = document.createElement("a");
      link.rel = "noreferrer";
      link.href = url;
      link.download = "";
      link.click();
    },
  });
  const error = list.error ?? request.error ?? download.error;
  if (list.isPending)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Checking export access…
      </p>
    );
  if (!error && !list.data?.enabled)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <LockKeyhole size={15} aria-hidden />
        Report exports are unavailable on this plan.
      </p>
    );
  return (
    <div className="rounded-xl border border-border bg-card text-sm">
      <button
        type="button"
        className="flex min-h-12 w-full items-center gap-2 rounded-xl px-4 py-3 font-medium hover:bg-accent"
        aria-expanded={expanded}
        onClick={() => {
          if (!expanded) void list.refetch();
          toggle(!expanded);
        }}
      >
        <FileDown size={17} className="text-primary" aria-hidden />
        Export report
        <ChevronDown
          className={expanded ? "ml-auto rotate-180" : "ml-auto"}
          size={16}
          aria-hidden
        />
      </button>
      {expanded && (
        <div className="grid min-w-0 gap-4 border-t border-border p-4">
          {list.data?.enabled && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="max-w-md">
                  <p className="font-medium">
                    All pages with the applied filters
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    Private to this session for one hour. Up to 5,000 rows for
                    spreadsheets or 500 for PDF, within 2 MB of report data.
                  </p>
                </div>
                <form
                  className="flex flex-wrap items-center gap-2"
                  onSubmit={form.handleSubmit(({ format }) => {
                    download.reset();
                    request.mutate(format);
                  })}
                >
                  <div>
                    <select
                      aria-label="Report format"
                      className={control}
                      {...form.register("format")}
                    >
                      <option value="csv">CSV</option>
                      <option value="xlsx">Excel (.xlsx)</option>
                      <option value="pdf">PDF</option>
                    </select>
                  </div>
                  <Button
                    variant="primary"
                    type="submit"
                    disabled={request.isPending}
                  >
                    {request.isPending ? "Queuing…" : "Create report"}
                  </Button>
                </form>
              </div>
              <div aria-live="polite">
                {list.data.items.length ? (
                  <ul className="divide-y divide-border border-t border-border">
                    {list.data.items.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 pt-3 pb-3 last:pb-0"
                      >
                        <div>
                          <p className="font-medium">
                            {item.label} · {item.format.toUpperCase()}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            Requested{" "}
                            {new Date(item.createdAt).toLocaleTimeString()} ·
                            Expires{" "}
                            {new Date(item.expiresAt).toLocaleTimeString()}
                          </p>
                        </div>
                        {item.state === "ready" ? (
                          <Button
                            disabled={download.isPending || request.isPending}
                            onClick={() => {
                              request.reset();
                              download.mutate(item.id);
                            }}
                          >
                            <Download size={15} aria-hidden />
                            {download.isPending &&
                            download.variables === item.id
                              ? "Opening…"
                              : "Download " + item.format.toUpperCase()}
                          </Button>
                        ) : item.state === "failed" ? (
                          <p className="text-destructive">
                            {issues[item.issue ?? "unavailable"]}
                          </p>
                        ) : (
                          <p className="text-primary">
                            {item.state === "queued"
                              ? "Queued"
                              : "Preparing file…"}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Your recent files will appear here.
                  </p>
                )}
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error.message}
            </p>
          )}
          <Button
            variant="ghost"
            className="justify-self-start px-1"
            disabled={
              list.isFetching || request.isPending || download.isPending
            }
            onClick={() => {
              request.reset();
              download.reset();
              void list.refetch();
            }}
          >
            <RefreshCw size={14} aria-hidden />
            Refresh files
          </Button>
        </div>
      )}
    </div>
  );
}
