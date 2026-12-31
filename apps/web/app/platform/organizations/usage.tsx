import type { platformSubscriptions } from "@proctara/contracts";
import type { z } from "zod";
import { Gauge } from "lucide-react";
import { Card } from "@/components/ui/card";
const number = new Intl.NumberFormat("en");
export const resources = [
  ["members", "Active members"],
  ["concurrentAttempts", "Live exam attempts"],
  ["assessments", "Assessments"],
  ["questions", "Question bank items"],
  ["cohorts", "Cohorts"],
  ["storage", "Storage (bytes)"],
] as const;

type Data = z.infer<typeof platformSubscriptions>;
export function Usage({
  org,
}: {
  org: {
    usage: Data["usage"] & { evidenceBytes?: string };
    limits: Data["current"]["limits"];
  };
}) {
  return (
    <Card>
      <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <Gauge size={19} className="text-primary" aria-hidden />
        Usage and limits
      </h2>
      <div
        className="mt-5 grid grid-cols-[1.4fr_1fr_1fr] gap-3 border-b border-border pb-3 text-right text-xs font-medium text-muted-foreground"
        aria-hidden
      >
        <span className="text-left">Resource</span>
        <span>Used</span>
        <span>Plan limit</span>
      </div>
      <dl className="divide-y divide-border">
        {resources.map(([key, label]) => {
          const used = BigInt(org.usage[key]);
          const limit = org.limits?.[key];
          const exceeded = limit != null && used > BigInt(limit);
          return (
            <div
              key={key}
              className="grid grid-cols-[1.4fr_1fr_1fr] items-baseline gap-3 py-4 text-sm wrap-anywhere"
            >
              <dt className="font-medium">{label}</dt>
              <dd className="text-right font-semibold tabular-nums">
                <span className="sr-only">Used </span>
                {number.format(used)}
              </dd>
              <dd className="text-right text-muted-foreground tabular-nums">
                <span className="sr-only">Plan limit </span>
                {limit === undefined
                  ? "Unavailable"
                  : limit === null
                    ? "No limit"
                    : number.format(BigInt(limit))}
              </dd>
              {exceeded && (
                <dd className="col-span-3 text-xs font-medium text-destructive">
                  Above the current limit
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      {org.usage.evidenceBytes !== undefined && (
        <div className="mt-3 rounded-xl bg-background p-4 text-sm">
          <p className="flex flex-wrap items-center justify-between gap-2 font-medium">
            Proctoring storage{" "}
            <span className="wrap-anywhere tabular-nums">
              {number.format(BigInt(org.usage.evidenceBytes))} bytes
            </span>
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Included in total storage. Evidence files are private.
          </p>
        </div>
      )}
    </Card>
  );
}
