"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { supportLookup, supportResult } from "@proctara/contracts";
import { ScanSearch, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control } from "@/components/ui/styles";
import { apiRequest, AccessError } from "@/lib/identity";
import { time } from "../../billing-list";

type Input = z.infer<typeof supportLookup>;
type Result = z.infer<typeof supportResult>;

const issues = {
  access: "Access changed before the report could finish.",
  limit: "The report exceeded an export limit.",
  unavailable: "The report service could not complete the request.",
};
const attempts = {
  live: "Exam in progress",
  due: "Awaiting finalization",
  submitted: "Exam finalized",
};
const exportsByState = {
  queued: "Export queued",
  processing: "Export processing",
  failed: "Export failed",
  ready: "Export ready",
};

function RecordStatus({ record }: { record: Result["record"] }) {
  if (!record)
    return (
      <>
        <h3 className="font-semibold">No matching record</h3>
        <p>
          Check the organization, record type and full ID. Expired exports are
          no longer available.
        </p>
      </>
    );
  if (record.kind === "receipt")
    return (
      <>
        <h3 className="font-semibold">Settled payment</h3>
        <p>Paid {time(record.paidAt)}</p>
        <p>
          Coverage from {time(record.periodStart)} to {time(record.periodEnd)}
        </p>
      </>
    );
  if (record.kind === "export")
    return (
      <>
        <h3 className="font-semibold">{exportsByState[record.state]}</h3>
        <p>
          Requested {time(record.createdAt)} · {record.attempts}{" "}
          {record.attempts === 1 ? "attempt" : "attempts"}
        </p>
        {record.issue && <p>{issues[record.issue]}</p>}
        {record.retryAt && <p>Retry scheduled for {time(record.retryAt)}</p>}
        <p>Expires {time(record.expiresAt)}</p>
      </>
    );
  return (
    <>
      <h3 className="font-semibold">{attempts[record.state]}</h3>
      <p>
        Started {time(record.startedAt)} · Deadline {time(record.deadline)}
      </p>
      {record.finishedAt && <p>Finalized {time(record.finishedAt)}</p>}
      {record.receiptDueAt && (
        <p>Submission receipt queued for {time(record.receiptDueAt)}</p>
      )}
    </>
  );
}

export function RecordLookup({ id }: { id: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const {
    register,
    handleSubmit,
    clearErrors,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Input>({
    resolver: zodResolver(supportLookup),
    defaultValues: { kind: "attempt", reference: "" },
  });
  const check = handleSubmit(async (input) => {
    setResult(null);
    try {
      const response = await apiRequest(
        "identity/platform/organizations/" + id + "/support/lookups",
        "POST",
        input,
        undefined,
        AbortSignal.timeout(10000),
      );
      const data = supportResult.parse(response);
      if (data.record && data.record.kind !== input.kind)
        throw Error("Unexpected record type");
      setResult(data);
    } catch (error) {
      if (error instanceof AccessError) {
        window.location.reload();
        return;
      }
      setError("root", {
        message:
          "Unable to verify this record. Check your connection and try again.",
      });
    }
  });
  return (
    <Card>
      <h2 className="flex items-center gap-2 font-semibold tracking-tight">
        <ScanSearch size={18} aria-hidden className="text-primary" />
        Check a record
      </h2>
      <p className="text-sm text-muted-foreground">
        Use an ID supplied by this organization. Only processing details are
        shown.
      </p>
      <form
        method="post"
        noValidate
        onSubmit={check}
        onChange={() => {
          setResult(null);
          clearErrors("root");
        }}
        aria-label="Record lookup"
      >
        <fieldset
          disabled={isSubmitting}
          className="mt-4 grid min-w-0 gap-3 lg:grid-cols-[13rem_minmax(0,1fr)_auto] lg:items-end"
        >
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            Record type
            <select className={control} {...register("kind")}>
              <option value="attempt">Exam attempt</option>
              <option value="export">Report export</option>
              <option value="receipt">Payment receipt</option>
            </select>
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">
            Record ID
            <input
              className={control}
              autoComplete="off"
              spellCheck={false}
              placeholder="Full UUID with hyphens"
              {...register("reference", {
                setValueAs: (value: string) => value.trim(),
              })}
              aria-invalid={!!errors.reference}
              aria-describedby={
                errors.reference ? "record-id-error" : undefined
              }
            />
          </label>
          <Button type="submit" variant="primary" className="min-h-11">
            <Search size={16} aria-hidden />
            {isSubmitting ? "Checking…" : "Check record"}
          </Button>
        </fieldset>
        {errors.reference && (
          <p
            role="alert"
            id="record-id-error"
            className="mt-2 text-sm text-destructive"
          >
            {errors.reference.message}
          </p>
        )}
        {errors.root && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {errors.root.message}
          </p>
        )}
      </form>
      <div role="status" aria-atomic="true">
        {result && (
          <div className="mt-4 grid gap-1.5 rounded-xl bg-background p-4 text-sm leading-5">
            <RecordStatus record={result.record} />
            <p className="mt-1 text-xs text-muted-foreground">
              Checked {time(result.asOf)}
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}
