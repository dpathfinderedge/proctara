"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  FlaskConical,
  ArrowUpRight,
  CircleCheck,
  Clock3,
  CircleAlert,
} from "lucide-react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import {
  checkoutList,
  checkoutLink,
  checkoutStatus,
  checkoutSelection,
} from "@proctara/contracts";
import { apiRequest, command } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control } from "@/components/ui/styles";
import { TestInvoices } from "./test-invoices";
import { names } from "./comparison";

const path = "organization/test-checkouts";
const money = new Intl.NumberFormat("en-NG", {
  style: "currency",
  currency: "NGN",
});
const date = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
type Payment = z.infer<typeof checkoutStatus>;
type Selection = z.infer<typeof checkoutSelection>;
const labels = {
  queued: "Queued",
  initializing: "Preparing",
  pending: "Pending",
  confirmed: "Confirmed",
  failed: "Failed",
  cancelled: "Cancelled",
  reversed: "Reversed",
  review: "Needs review",
};
const renewalLabels = {
  waiting: "Awaiting subscription",
  active: "Renewal active",
  attention: "Payment needs attention",
  nonRenewing: "Renewal stopped",
  cancelled: "Subscription cancelled",
  completed: "Subscription complete",
  review: "Renewal needs review",
  unstarted: "Subscription not started",
};

function RenewalDetails({
  renewal,
}: {
  renewal: NonNullable<Payment["renewal"]>;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs leading-5">
      <span className="font-medium text-foreground" role="status">
        {renewal.stopping
          ? "Checking stop request…"
          : renewalLabels[renewal.state]}
      </span>
      {renewal.nextPaymentAt && !renewal.stopping && (
        <span className="text-muted-foreground">
          Next test payment{" "}
          <time dateTime={renewal.nextPaymentAt}>
            {date.format(new Date(renewal.nextPaymentAt))} UTC
          </time>
        </span>
      )}
      {renewal.period && (
        <span className="basis-full text-muted-foreground">
          {renewal.period.state === "expired" ? (
            "Simulated access ended. The workspace plan is unchanged."
          ) : (
            <>
              {renewal.period.state === "pastDue"
                ? "Three-day test grace period ends "
                : renewal.period.state === "cancelling"
                  ? "Test access ends "
                  : "Test period ends "}
              <time
                className="font-medium text-foreground"
                dateTime={renewal.period.periodEnd}
              >
                {date.format(new Date(renewal.period.periodEnd))} UTC
              </time>
              .
            </>
          )}
        </span>
      )}
    </div>
  );
}
const active = (item: Payment) =>
  ["queued", "initializing"].includes(item.state) ||
  (item.state === "pending" && !item.startsAt);

function ScheduleChange({
  item,
  startsAt,
  amountMinor,
  disabled,
  submit,
  cancel,
}: {
  item: Payment;
  startsAt: string;
  amountMinor: number;
  disabled: boolean;
  submit: (selection: Selection) => Promise<void>;
  cancel: () => void;
}) {
  const {
    register,
    control: fields,
    handleSubmit,
  } = useForm<Selection>({
    resolver: zodResolver(checkoutSelection),
    defaultValues: { tier: item.tier, cadence: item.cadence },
  });
  const [tier, cadence] = useWatch({
    control: fields,
    name: ["tier", "cadence"],
  });
  const same = tier === item.tier && cadence === item.cadence;
  return (
    <form
      id={"change-" + item.id}
      onSubmit={handleSubmit(submit)}
      aria-label="Change test subscription"
      className="grid w-full gap-4 rounded-xl border border-border bg-muted/40 p-4 text-sm sm:grid-cols-2"
    >
      <div className="sm:col-span-2">
        <h4 className="font-semibold">Change at period end</h4>
        <p className="mt-1 leading-6 text-muted-foreground">
          The first {money.format(amountMinor / 100)} test payment is due on{" "}
          <time className="font-medium text-foreground" dateTime={startsAt}>
            {date.format(new Date(startsAt))} UTC
          </time>
          . Paystack will reuse the test card for up to three payments. No
          charge or credit applies today.
        </p>
      </div>
      <label className="grid gap-2 font-medium">
        New plan
        <select className={control} {...register("tier")} disabled={disabled}>
          <option value="starter">Starter</option>
          <option value="professional">Professional</option>
        </select>
      </label>
      <label className="grid gap-2 font-medium">
        New interval
        <select
          className={control}
          {...register("cadence")}
          disabled={disabled}
        >
          <option value="monthly">Monthly</option>
          <option value="annual">Annual</option>
        </select>
      </label>
      <div className="flex flex-wrap items-center justify-end gap-2 sm:col-span-2">
        {same && (
          <p className="mr-auto text-xs text-muted-foreground">
            Select a different plan or interval.
          </p>
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={cancel}
          disabled={disabled}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={same || disabled}>
          Confirm change
        </Button>
      </div>
    </form>
  );
}

export function TestPayments({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const {
    register,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm<Selection>({
    resolver: zodResolver(checkoutSelection),
    shouldUnregister: true,
    defaultValues: { tier: "starter", cadence: "monthly" },
  });
  const last = useRef<{ selection: string; requestKey: string } | null>(null);
  const [requestedId, setRequestedId] = useState("");
  const [confirmId, setConfirmId] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [watchUntil, setWatchUntil] = useState(0);
  const query = useQuery({
    queryKey: ["test-payments", organizationId, userId],
    queryFn: async ({ signal }) =>
      checkoutList.parse(
        await apiRequest(
          "identity/" + path,
          "GET",
          undefined,
          organizationId,
          signal,
        ),
      ),
    refetchInterval: (query) => {
      const rows = query.state.data?.items ?? [];
      if (query.state.error) return false;
      if (
        watchUntil > Date.now() ||
        rows.some(
          (p) =>
            p.renewal?.stopping ||
            p.state === "queued" ||
            p.state === "initializing",
        )
      )
        return 3000;
      if (
        rows.some((item) => active(item) || item.renewal?.state === "waiting")
      )
        return 15000;
      if (!query.state.data) return false;
      const asOf = Date.parse(query.state.data.asOf);
      const deadlines = rows.flatMap((row) =>
        [row.renewal?.period?.periodEnd, row.startsAt].flatMap((value) =>
          value && Date.parse(value) > asOf ? [Date.parse(value)] : [],
        ),
      );
      if (!deadlines.length) return false;
      return Math.min(
        2147483647,
        Math.max(1000, Math.min(...deadlines) - asOf + 250),
      );
    },
    retry: false,
  });
  if (query.isError)
    return (
      <Card>
        <p role="alert">Payment status is unavailable.</p>
        <Button className="mt-3" onClick={() => query.refetch()}>
          Try again
        </Button>
      </Card>
    );
  if (!query.data?.amountMinor) return null;
  const { amountMinor, items, recurringEnabled, recurringBlocked } = query.data;
  const disabled = busy || isSubmitting;
  const requested = items.find((item) => item.id === requestedId);
  const feedback = requested
    ? requested.startsAt && (active(requested) || requested.state === "review")
      ? requested.state === "review"
        ? "The change needs verification. Check status before trying again."
        : "Checking the scheduled change with Paystack…"
      : requested.startsAt && requested.state === "pending"
        ? "Change scheduled. Payment is due at the end of the current period."
        : requested.canOpen
          ? "Your test payment is ready. Select Open Paystack to continue."
          : requested.state === "queued" || requested.state === "initializing"
            ? "Preparing a secure Paystack link…"
            : requested.state === "pending"
              ? "Waiting for Paystack to verify this test. Check its status before starting another."
              : "Test payment status · " + labels[requested.state]
    : message;
  async function perform(task: () => Promise<void>) {
    setError("");
    setMessage("");
    setRequestedId("");
    setBusy(true);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  function start(
    data: Selection,
    replacement?: { checkoutId: string; startsAt: string },
  ) {
    return perform(async () => {
      const selection = JSON.stringify({ ...data, amountMinor, replacement });
      if (last.current?.selection !== selection)
        last.current = { selection, requestKey: crypto.randomUUID() };
      const created = checkoutStatus.parse(
        await command(
          path,
          "POST",
          {
            ...data,
            ...(replacement ? { replacement, recurring: true } : {}),
            expectedAmountMinor: amountMinor,
            requestKey: last.current.requestKey,
          },
          organizationId,
        ),
      );
      last.current = null;
      setConfirmId("");
      setRequestedId(created.id);
      await query.refetch();
    });
  }
  function action(row: Payment, op: "open" | "verify" | "stop") {
    return perform(async () => {
      const response = await command(
        path + "/" + row.id + "/" + op,
        "POST",
        {},
        organizationId,
      );
      if (op === "open") {
        window.location.assign(checkoutLink.parse(response).url);
        return;
      }
      checkoutStatus.parse(response);
      setConfirmId("");
      setMessage(
        op === "stop"
          ? "Stop requested. Check the renewal status below for confirmation."
          : "Status check requested. The payment list refreshes automatically.",
      );
      setWatchUntil(Date.now() + 30000);
      await query.refetch();
    });
  }
  return (
    <Card>
      <section aria-labelledby="test-heading">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="test-heading" className="flex items-center gap-2">
            <FlaskConical size={19} className="text-primary" aria-hidden />
            Test payments
          </h2>
          <span className="rounded-full border border-primary/20 bg-accent px-2.5 py-1 text-xs font-semibold text-primary">
            Paystack sandbox
          </span>
        </div>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
          Use Paystack test details only. Each simulated payment is{" "}
          {money.format(amountMinor / 100)}. No money moves and your workspace
          plan stays the same.
        </p>
        <form
          onSubmit={handleSubmit((data) => start(data))}
          className="mt-5 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]"
        >
          <label className="grid gap-2 text-sm font-medium">
            Test plan
            <select
              {...register("tier")}
              className={control}
              disabled={disabled}
            >
              <option value="starter">Starter</option>
              <option value="professional">Professional</option>
            </select>
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Test interval
            <select
              {...register("cadence")}
              className={control}
              disabled={disabled}
            >
              <option value="monthly">Monthly</option>
              <option value="annual">Annual</option>
            </select>
          </label>
          {recurringEnabled && (
            <div className="sm:col-span-full lg:col-span-2 lg:row-start-2">
              {recurringBlocked ? (
                <p className="text-sm leading-6 text-muted-foreground">
                  Only one-time tests are available here while a subscription is
                  open or paid. Manage renewal and plan changes below.
                </p>
              ) : (
                <label className="flex cursor-pointer items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    {...register("recurring")}
                    disabled={disabled}
                    className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                  />
                  <span className="grid gap-1">
                    <span className="font-medium">
                      Simulate recurring payments
                    </span>
                    <span className="text-xs leading-5 text-muted-foreground">
                      Up to three test invoices at the selected interval. You
                      can stop renewal below.
                    </span>
                  </span>
                </label>
              )}
            </div>
          )}
          <Button
            type="submit"
            className="min-h-11 lg:col-start-3 lg:row-start-1"
            variant="primary"
            disabled={disabled}
          >
            {isSubmitting ? "Requesting…" : "Start test payment"}
          </Button>
        </form>
        {feedback && (
          <p className="mt-4 text-sm text-muted-foreground" role="status">
            {feedback}
          </p>
        )}
        {error && (
          <p className="mt-4 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <h3 className="mt-7 border-b border-border pb-3 text-sm font-semibold">
          Recent tests
        </h3>
        {items.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">
            No test payments yet.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => {
              const Icon = active(item)
                ? Clock3
                : item.state === "confirmed"
                  ? CircleCheck
                  : CircleAlert;
              return (
                <li
                  key={item.id}
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-4 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span className="font-semibold">
                        {names[item.tier]} ·{" "}
                        {item.cadence === "annual" ? "Annual" : "Monthly"}
                      </span>
                      <span className="tabular-nums">
                        {money.format(item.amountMinor / 100)}
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2 py-1 text-xs font-medium">
                        <Icon
                          aria-hidden
                          size={14}
                          className={
                            item.state === "failed"
                              ? "text-destructive"
                              : "text-primary"
                          }
                        />
                        {item.startsAt && item.state === "pending"
                          ? "Scheduled"
                          : labels[item.state]}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
                      <time dateTime={item.createdAt}>
                        {date.format(new Date(item.createdAt))} UTC
                      </time>
                      <span className="block font-mono text-[11px] wrap-anywhere select-all sm:text-xs">
                        {item.reference}
                      </span>
                    </p>
                    {item.renewal && <RenewalDetails renewal={item.renewal} />}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {item.canReplace && (
                      <Button
                        type="button"
                        disabled={disabled}
                        aria-expanded={confirmId === item.id}
                        aria-controls={
                          confirmId === item.id
                            ? "change-" + item.id
                            : undefined
                        }
                        onClick={() =>
                          setConfirmId(confirmId === item.id ? "" : item.id)
                        }
                      >
                        Change plan
                      </Button>
                    )}
                    {item.canCheck && (
                      <Button
                        className="px-2.5"
                        variant="ghost"
                        disabled={disabled}
                        onClick={() => action(item, "verify")}
                      >
                        Check status
                      </Button>
                    )}
                    {item.renewal &&
                      ["active", "attention"].includes(item.renewal.state) &&
                      !item.renewal.stopping && (
                        <Button
                          type="button"
                          disabled={disabled}
                          aria-expanded={confirmId === item.id}
                          aria-controls={
                            confirmId === item.id
                              ? "stop-" + item.id
                              : undefined
                          }
                          onClick={() =>
                            setConfirmId(confirmId === item.id ? "" : item.id)
                          }
                        >
                          Stop renewal
                        </Button>
                      )}
                    {item.canOpen && (
                      <Button
                        className="px-3"
                        disabled={disabled}
                        onClick={() => action(item, "open")}
                      >
                        Open Paystack <ArrowUpRight size={16} aria-hidden />
                      </Button>
                    )}
                  </div>
                  {confirmId === item.id &&
                    item.canReplace &&
                    item.renewal?.period?.periodEnd && (
                      <ScheduleChange
                        item={item}
                        amountMinor={amountMinor}
                        disabled={disabled}
                        startsAt={item.renewal.period.periodEnd}
                        cancel={() => setConfirmId("")}
                        submit={(data) =>
                          start(data, {
                            checkoutId: item.id,
                            startsAt: item.renewal?.period?.periodEnd ?? "",
                          })
                        }
                      />
                    )}
                  {confirmId === item.id &&
                    item.renewal &&
                    !item.renewal.stopping &&
                    ["active", "attention"].includes(item.renewal.state) && (
                      <div
                        id={"stop-" + item.id}
                        className="flex w-full flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/40 p-4"
                      >
                        <p className="text-sm leading-6">
                          Stop future test payments for this subscription? The
                          paid period stays in place. No automatic prorated
                          charge or credit applies.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            disabled={disabled}
                            onClick={() => setConfirmId("")}
                          >
                            Keep renewal
                          </Button>
                          <Button
                            type="button"
                            variant="primary"
                            disabled={disabled}
                            onClick={() => action(item, "stop")}
                          >
                            Confirm stop
                          </Button>
                        </div>
                      </div>
                    )}
                </li>
              );
            })}
          </ul>
        )}
        <TestInvoices
          key={organizationId + ":" + userId}
          organizationId={organizationId}
          userId={userId}
        />
      </section>
    </Card>
  );
}
