"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Download, ReceiptText, RefreshCw } from "lucide-react";
import type { z } from "zod";
import { testInvoicePage, testReceipt } from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { names } from "./comparison";

const path = "identity/organization/test-invoices";
const money = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
});
const day = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const labels = {
  pending: "Pending",
  attention: "Needs attention",
  unverified: "Unverified",
  paid: "Paid",
  reversed: "Reversed",
};
const period = (start: string, end: string) =>
  day.format(new Date(start)) + " – " + day.format(new Date(end));
type Receipt = z.infer<typeof testReceipt>;

function saveReceipt(item: Receipt) {
  const body = [
    "Proctara · Paystack sandbox",
    "Test payment receipt",
    "Simulation only. No money was collected.",
    "",
    "Receipt ID  " + item.id,
    "Checkout  " + item.reference,
    "Plan  " +
      names[item.tier] +
      " · " +
      (item.cadence === "annual" ? "Annual" : "Monthly"),
    "Period (UTC)  " + period(item.periodStart, item.periodEnd),
    "Simulated amount  " +
      item.currency +
      " " +
      (item.amountMinor / 100).toFixed(2),
    "Paid at (UTC)  " + item.paidAt,
    "Verified at (UTC)  " + item.checkedAt,
  ].join("\r\n");
  const link = document.createElement("a");
  const url = URL.createObjectURL(
    new Blob([body], { type: "text/plain;charset=utf-8" }),
  );
  link.href = url;
  link.download = "proctara-test-receipt-" + item.id + ".txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TestInvoices({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [pages, setPages] = useState<string[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState(false);
  const after = pages.at(-1);
  const query = useQuery({
    queryKey: ["test-invoices", organizationId, userId, after ?? null],
    queryFn: async ({ signal }) =>
      testInvoicePage.parse(
        await apiRequest(
          path + (after ? "?after=" + after : ""),
          "GET",
          undefined,
          organizationId,
          signal,
        ),
      ),
    enabled: expanded,
    retry: false,
    gcTime: 0,
    refetchInterval: (q) =>
      q.state.data?.items.some(
        (item) => item.state === "pending" || item.state === "unverified",
      )
        ? 30000
        : false,
  });
  const { data } = query;
  async function download(id: string) {
    setError(false);
    setBusy(id);
    try {
      const receipt = testReceipt.parse(
        await apiRequest(
          path + "/" + id + "/receipt",
          "GET",
          undefined,
          organizationId,
        ),
      );
      if (receipt.id !== id) throw Error("Unexpected receipt");
      saveReceipt(receipt);
    } catch {
      setError(true);
      await query.refetch();
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="mt-5 border-t border-border pt-3">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="test-invoices"
        onClick={() => {
          setExpanded(!expanded);
          setError(false);
        }}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-lg text-left text-sm font-semibold hover:text-primary"
      >
        <ReceiptText size={18} className="text-primary" aria-hidden />{" "}
        Subscription invoices
        <ChevronDown
          size={18}
          className={expanded ? "ml-auto rotate-180" : "ml-auto"}
          aria-hidden
        />
      </button>
      <section
        id="test-invoices"
        aria-label="Subscription invoices"
        hidden={!expanded}
      >
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs leading-5 text-muted-foreground">
            Test periods are shown in UTC. Only verified payments have receipts.
          </p>
          <Button
            variant="ghost"
            className="px-2"
            disabled={query.isFetching}
            onClick={() => query.refetch()}
          >
            <RefreshCw size={15} aria-hidden />
            Refresh invoices
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            Receipt unavailable. Check the payment status and try again.
          </p>
        )}
        {query.isError ? (
          <p role="alert" className="py-3 text-sm">
            Invoice history is unavailable. Refresh to try again.
          </p>
        ) : !data ? (
          <p role="status" className="py-3 text-sm">
            Loading invoices…
          </p>
        ) : data.items.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground">
            No subscription invoices yet.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {data.items.map((item) => (
              <li
                key={item.id}
                className="grid gap-x-5 gap-y-2 py-4 sm:grid-cols-[1fr_auto_9rem] sm:items-center"
              >
                <div className="min-w-0 text-sm">
                  <p className="font-medium">
                    {names[item.tier]} ·{" "}
                    {item.cadence === "annual" ? "Annual" : "Monthly"}
                  </p>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {period(item.periodStart, item.periodEnd)}
                    <span className="ml-2 inline-block font-mono text-[11px]">
                      #{item.id.slice(0, 8)}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-sm tabular-nums">
                  {money.format(item.amountMinor / 100)}
                  <span
                    className={
                      "rounded-full px-2.5 py-1 text-xs font-medium " +
                      (item.state === "attention"
                        ? "bg-destructive-soft text-destructive"
                        : item.state === "paid"
                          ? "bg-accent text-primary"
                          : "bg-muted text-muted-foreground")
                    }
                  >
                    {labels[item.state]}
                  </span>
                </div>
                {item.state === "paid" && (
                  <Button
                    className="justify-self-start px-3 sm:justify-self-end"
                    aria-label={
                      "Download receipt for " +
                      names[item.tier] +
                      " " +
                      day.format(new Date(item.periodStart)) +
                      " " +
                      item.id.slice(0, 8)
                    }
                    disabled={!!busy}
                    onClick={() => download(item.id)}
                  >
                    <Download aria-hidden size={16} />
                    {busy === item.id ? "Preparing…" : "Receipt"}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
        {(after || data?.next) && (
          <div className="mt-2 flex flex-wrap justify-between gap-2">
            <Button
              onClick={() => setPages((p) => p.slice(0, -1))}
              disabled={!after || query.isFetching}
            >
              Newer invoices
            </Button>
            <Button
              onClick={() => {
                if (data?.next) setPages([...pages, data.next]);
              }}
              disabled={!data?.next || query.isFetching}
            >
              Older invoices
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
