"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  LoaderCircle,
  ReceiptText,
  RefreshCw,
} from "lucide-react";
import { paymentPage } from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { money, names } from "./comparison";

const path = "identity/organization/payments";
const day = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const date = (iso: string) => day.format(new Date(iso));

export function PaymentHistory({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const [pages, setPages] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const request = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  const after = pages.at(-1);
  const query = useQuery({
    queryKey: ["payments", organizationId, userId, after ?? null],
    queryFn: async ({ signal }) =>
      paymentPage.parse(
        await apiRequest(
          path + (after ? "?after=" + after : ""),
          "GET",
          undefined,
          organizationId,
          signal,
        ),
      ),
    retry: false,
    gcTime: 0,
  });

  function move(next: string[]) {
    setError(false);
    setSaved(false);
    setPages(next);
    heading.current?.focus();
  }

  async function download(id: string) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(id);
    setError(false);
    setSaved(false);
    try {
      const filename = "proctara-receipt-" + id + ".pdf";
      const response = await fetch("/api/v1/" + path + "/" + id + "/receipt", {
        headers: { "X-Proctara-Workspace": organizationId },
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
      });
      if (
        !response.ok ||
        response.headers.get("content-type")?.split(";")[0] !==
          "application/pdf" ||
        !response.headers.get("content-disposition")?.includes(filename)
      )
        throw Error("Invalid receipt");
      const file = await response.blob();
      if ((await file.slice(0, 5).text()) !== "%PDF-")
        throw Error("Invalid PDF");
      if (controller.signal.aborted) return;
      const link = document.createElement("a");
      const url = URL.createObjectURL(file);
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSaved(true);
    } catch {
      if (!controller.signal.aborted) {
        setError(true);
        await query.refetch();
      }
    } finally {
      request.current = null;
      setBusy("");
    }
  }
  const { data } = query;
  return (
    <Card role="region" aria-label="Payment history">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 ref={heading} tabIndex={-1} className="flex items-center gap-2">
            <ReceiptText size={18} className="text-primary" aria-hidden />
            Payment history
          </h2>
          <p className="mt-1 text-sm leading-5 text-muted-foreground">
            Subscription payments and PDF receipts. Dates are in UTC.
          </p>
        </div>
        <Button
          variant="ghost"
          aria-label="Refresh payment history"
          className="size-10 p-0"
          disabled={query.isFetching || !!busy}
          onClick={() => {
            setError(false);
            setSaved(false);
            void query.refetch();
          }}
        >
          <RefreshCw
            size={16}
            aria-hidden
            className={query.isFetching ? "motion-safe:animate-spin" : ""}
          />
        </Button>
      </div>
      {query.isError ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm">
            Payment history is unavailable. Refresh to try again.
          </p>
          {after && <Button onClick={() => move([])}>Latest payments</Button>}
        </div>
      ) : !data ? (
        <p role="status" className="mt-5 text-sm">
          Loading payments…
        </p>
      ) : !data.items.length ? (
        <p className="mt-5 rounded-xl border border-dashed border-border bg-muted/40 px-4 py-5 text-sm text-muted-foreground">
          No payments yet. Your first receipt will appear here after payment is
          confirmed.
        </p>
      ) : (
        <>
          {error && (
            <p role="alert" className="mt-4 text-sm text-destructive">
              Receipt unavailable. Check your access and try again.
            </p>
          )}
          <p role="status" className="sr-only">
            {busy
              ? "Preparing receipt…"
              : saved
                ? "Receipt download started."
                : "Page " + (pages.length + 1) + " of payment history"}
          </p>
          <ul className="mt-5 divide-y divide-border border-t border-border">
            {data.items.map((item) => {
              const plan = names[item.tier];
              const working = busy === item.receiptId;
              const Icon = working ? LoaderCircle : Download;
              return (
                <li
                  key={item.receiptId}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 py-4 last:pb-0 md:grid-cols-[minmax(0,1fr)_7rem_auto_6.5rem] md:gap-5"
                >
                  <div className="min-w-0 space-y-1 max-md:col-span-2">
                    <p className="text-sm font-semibold">
                      {plan}{" "}
                      <span className="font-normal text-muted-foreground">
                        ·{" "}
                        {item.price.cadence === "monthly"
                          ? "Monthly"
                          : "Annual"}
                      </span>
                    </p>
                    <p className="text-xs leading-5 text-muted-foreground">
                      {date(item.periodStart)} – {date(item.periodEnd)}
                    </p>
                  </div>
                  <div className="text-xs leading-5 text-muted-foreground max-md:col-span-2">
                    Paid{" "}
                    <time
                      className="text-foreground md:block"
                      dateTime={item.paidAt}
                    >
                      {date(item.paidAt)}
                    </time>
                  </div>
                  <p className="min-w-0 text-sm font-semibold tabular-nums [overflow-wrap:anywhere] md:text-right">
                    {money(item.price)}
                  </p>
                  <Button
                    variant="secondary"
                    className="justify-self-end px-3"
                    aria-label={
                      "Download PDF for " +
                      plan +
                      " paid " +
                      date(item.paidAt) +
                      ", receipt " +
                      item.receiptId.slice(0, 8)
                    }
                    disabled={!!busy}
                    onClick={() => download(item.receiptId)}
                  >
                    <Icon
                      size={15}
                      aria-hidden
                      className={working ? "motion-safe:animate-spin" : ""}
                    />
                    {working ? "Saving…" : "PDF"}
                  </Button>
                </li>
              );
            })}
          </ul>
          {(after || data.next) && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
              <Button
                variant="ghost"
                className="px-2"
                aria-label="Newer payments"
                disabled={!after || !!busy}
                onClick={() => move(pages.slice(0, -1))}
              >
                <ChevronLeft size={15} aria-hidden />
                Newer
              </Button>
              <span className="text-xs text-muted-foreground">
                Page {pages.length + 1}
              </span>
              <Button
                variant="ghost"
                className="px-2"
                aria-label="Older payments"
                disabled={!data.next || !!busy}
                onClick={() => {
                  if (data.next) move([...pages, data.next]);
                }}
              >
                Older
                <ChevronRight size={15} aria-hidden />
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}
