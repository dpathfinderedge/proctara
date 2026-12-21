import { EvidenceViewer } from "./evidence-viewer";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, ChevronDown } from "lucide-react";
import type { z } from "zod";
import {
  signalTimeline,
  signalHistory,
  signalReview,
  reviewSignalInput,
} from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { control, toolsRow } from "@/components/ui/styles";
import type { Scope } from "./picker";

type Props = Scope & { assignmentId: string; membershipId: string };
type Signal = z.infer<typeof signalTimeline>["items"][number];
type Review = z.infer<typeof signalReview>;
export const kinds = {
  cameraInterrupted: "Camera interrupted",
  blur: "Window lost focus",
  hidden: "Tab hidden",
  fullscreenExit: "Left fullscreen",
  connectionGap: "Connection gap over 45 seconds",
  takeover: "Resumed in another window within 30 seconds",
};
const decisions = {
  followUp: "Follow up",
  technical: "Technical issue",
  cleared: "No concern",
};
function key(p: Props) {
  return [
    "assignments",
    p.organizationId,
    p.userId,
    p.assignmentId,
    "signal-reviews",
    p.membershipId,
  ];
}
function path(p: Props) {
  return "assignments/" + p.assignmentId;
}
export function stamp(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  });
}

export function SignalTimeline(p: Props) {
  const [open, toggle] = useState(false);
  return (
    <div className="w-full">
      <Button
        variant="ghost"
        className="px-0"
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <History size={16} />
        Signal timeline
        <ChevronDown size={15} className={open ? "rotate-180" : ""} />
      </Button>
      {open && <Timeline {...p} />}
    </div>
  );
}
function Timeline(p: Props) {
  const [pinned, pin] = useState<Signal | null>(null);
  const [after, page] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [...key(p), "events", after],
    refetchInterval: 30000,
    gcTime: 0,
    retry: false,
    queryFn: async ({ signal }) =>
      signalTimeline.parse(
        await apiRequest(
          path(p) +
            "/signals?membershipId=" +
            p.membershipId +
            (after ? "&after=" + after : ""),
          "GET",
          undefined,
          p.organizationId,
          signal,
        ),
      ),
  });
  const items = query.data?.items ?? [];
  // Keep the keyed form mounted if a burst of reports pushes it off page one.
  const visible =
    pinned && !items.some((item) => item.id === pinned.id)
      ? [...items, pinned]
      : items;
  return (
    <section
      className="my-2 grid min-w-0 gap-3 rounded-xl border border-border bg-card p-4"
      aria-label="Signal timeline"
    >
      <div className={toolsRow}>
        <strong>Attempt signals</strong>
        <Button
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          Refresh timeline
        </Button>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        Newest first · {Intl.DateTimeFormat().resolvedOptions().timeZone}.
        Reports may be incomplete. Reviews are private and never change a grade.
      </p>
      {query.isError ? (
        <p role="alert">Cannot load signals. Check your access and refresh.</p>
      ) : !query.data ? (
        <p role="status">Loading signals…</p>
      ) : (
        <>
          {!query.data.items.length && <p>No signals recorded.</p>}
          <ol className="grid min-w-0 gap-4">
            {visible.map((item) => (
              <li
                key={item.id}
                className="min-w-0 border-l-2 border-border pl-3"
              >
                <p className="text-xs text-muted-foreground">
                  Attempt {item.attempt} · {stamp(item.recordedAt)}
                </p>
                <p className="mt-1 font-semibold">
                  {item.kind === "snapshot" ? "Webcam still" : kinds[item.kind]}
                </p>
                {item.kind === "snapshot" ? (
                  item.evidenceExpiresAt ? (
                    <EvidenceViewer
                      assignmentId={p.assignmentId}
                      organizationId={p.organizationId}
                      signalId={item.id}
                      expiresAt={item.evidenceExpiresAt}
                    />
                  ) : (
                    <p>Image no longer available</p>
                  )
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {item.kind === "connectionGap"
                      ? "Connectivity"
                      : item.kind === "takeover"
                        ? "Session activity · Reloads can trigger this signal"
                        : "Browser report"}
                  </p>
                )}
                <ReviewPanel
                  p={p}
                  item={item}
                  pin={pin}
                  locked={!!pinned && pinned.id !== item.id}
                />
              </li>
            ))}
          </ol>
          <div className={toolsRow}>
            {after && (
              <Button disabled={!!pinned} onClick={() => page(null)}>
                Newest signals
              </Button>
            )}
            {query.data.next && (
              <Button disabled={!!pinned} onClick={() => page(query.data.next)}>
                Older signals
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Note({ value }: { value: Review }) {
  return (
    <div className="mt-2 rounded-lg bg-muted/50 p-3">
      <strong>{decisions[value.decision]}</strong>
      <p className="whitespace-pre-wrap wrap-anywhere">{value.note}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Review {value.revision} · {stamp(value.createdAt)}
      </p>
    </div>
  );
}

function ReviewPanel({
  p,
  item,
  pin,
  locked,
}: {
  p: Props;
  item: Signal;
  pin: (item: Signal | null) => void;
  locked: boolean;
}) {
  const [editing, edit] = useState<number | null>(null);
  const [history, show] = useState(false);
  const client = useQueryClient();
  const form = useForm({ defaultValues: { note: "", decision: "followUp" } });
  const save = useMutation({
    mutationFn: async (input: z.infer<typeof reviewSignalInput>) =>
      signalReview.parse(
        await apiRequest(
          path(p) + "/signal-reviews",
          "POST",
          input,
          p.organizationId,
        ),
      ),
    onSuccess: async () => {
      form.reset();
      edit(null);
      pin(null);
      show(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: key(p) }),
        client.invalidateQueries({
          queryKey: [
            "assignments",
            p.organizationId,
            p.userId,
            p.assignmentId,
            "monitor",
          ],
        }),
      ]);
    },
  });
  return (
    <>
      {item.latest && <Note value={item.latest} />}
      <div className={toolsRow}>
        {editing === null && (
          <Button
            variant="ghost"
            className="px-0"
            disabled={locked}
            onClick={() => {
              save.reset();
              pin(item);
              edit(item.latest?.revision ?? 0);
            }}
          >
            {item.latest ? "Update review" : "Review signal"}
          </Button>
        )}
        {item.latest && item.latest.revision > 1 && (
          <Button
            variant="ghost"
            aria-expanded={history}
            onClick={() => show(!history)}
          >
            Review history
          </Button>
        )}
      </div>
      {history && <HistoryList p={p} id={item.id} />}
      {editing !== null && (
        <form
          className="mt-3 grid gap-3"
          onSubmit={form.handleSubmit((values) => {
            const result = reviewSignalInput.safeParse({
              ...values,
              revision: editing,
              signalId: item.id,
            });
            if (!result.success)
              return form.setError("note", {
                message: "Enter a note of up to 1,000 characters.",
              });
            save.mutate(result.data);
          })}
        >
          <label>
            Review outcome
            <select className={control} {...form.register("decision")}>
              {Object.entries(decisions).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Private review note
            <textarea
              className={control}
              required
              maxLength={1000}
              rows={3}
              {...form.register("note")}
            />
          </label>
          {form.formState.errors.note && (
            <p role="alert">{form.formState.errors.note.message}</p>
          )}
          {save.error && <p role="alert">{save.error.message}</p>}
          {editing !== (item.latest?.revision ?? 0) && (
            <p role="alert">
              A newer review is available. Cancel and reopen to review the
              latest note.
            </p>
          )}
          <div className={toolsRow}>
            <Button
              variant="primary"
              type="submit"
              disabled={
                save.isPending || editing !== (item.latest?.revision ?? 0)
              }
            >
              Save review
            </Button>
            <Button
              disabled={save.isPending}
              onClick={() => {
                form.reset();
                pin(null);
                edit(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}
    </>
  );
}

function HistoryList({ p, id }: { p: Props; id: string }) {
  const [after, page] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [...key(p), "history", id, after],
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      signalHistory.parse(
        await apiRequest(
          path(p) +
            "/signal-reviews?signalId=" +
            id +
            (after ? "&after=" + after : ""),
          "GET",
          undefined,
          p.organizationId,
          signal,
        ),
      ),
  });
  if (query.error)
    return (
      <p role="alert">
        Cannot load reviews.{" "}
        <Button onClick={() => void query.refetch()}>Retry</Button>
      </p>
    );
  if (!query.data) return <p role="status">Loading history…</p>;
  return (
    <div aria-label="Review history" role="region">
      {query.data.items.map((value) => (
        <Note key={value.id} value={value} />
      ))}
      <div className={toolsRow}>
        {after && <Button onClick={() => page(null)}>Newest reviews</Button>}
        {query.data.next && (
          <Button onClick={() => page(query.data.next)}>Older reviews</Button>
        )}
      </div>
    </div>
  );
}
