import { control } from "@/components/ui/styles";
import { useState } from "react";
import type { z } from "zod";
import type {
  billingOverview,
  billingPrice,
  billingTier,
} from "@proctara/contracts";
import { Check, Minus } from "lucide-react";
import { Card } from "@/components/ui/card";

export const names: Record<z.infer<typeof billingTier>, string> = {
  free: "Free",
  starter: "Starter",
  professional: "Professional",
  enterprise: "Enterprise",
  custom: "Custom",
};
export function money(price: z.infer<typeof billingPrice>) {
  // Preserve the exact amount even when the minor-unit value exceeds JS safe integer precision.
  const amount = price.amountMinor.padStart(price.minorDigits + 1, "0");
  const offset = amount.length - price.minorDigits;
  const whole = BigInt(amount.slice(0, offset)).toLocaleString("en");
  return (
    price.currency +
    " " +
    whole +
    (price.minorDigits ? "." + amount.slice(offset) : "")
  );
}
export function size(value: string) {
  const bytes = BigInt(value);
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB"];
  let unit = 0;
  let divisor = 1n;
  while (bytes >= divisor * 1024n && unit < units.length - 1) {
    unit++;
    divisor *= 1024n;
  }
  return (
    (Number(bytes) / Number(divisor)).toLocaleString("en", {
      maximumFractionDigits: 2,
    }) +
    " " +
    units[unit]
  );
}
type Data = z.infer<typeof billingOverview>;
type Plan = Data["catalog"][number];
const features: [string, (p: Plan) => boolean][] = [
  ["Bank imports", (p) => p.bankImports],
  ["Cohorts", (p) => p.capabilities.includes("cohortManagement")],
  ["Live monitoring", (p) => p.capabilities.includes("browserProctoring")],
  ["Webcam evidence", (p) => p.capabilities.includes("webcamProctoring")],
  ["Report exports", (p) => p.capabilities.includes("reportExports")],
];
const limits = [
  ["Members", "members"],
  ["Concurrent attempts", "concurrentAttempts"],
  ["Assessments", "assessments"],
  ["Bank questions", "questions"],
  ["Active cohorts", "cohorts"],
  ["Storage", "storage"],
] as const;
function limit(plan: Plan, key: (typeof limits)[number][1]) {
  if (key === "cohorts" && !plan.capabilities.includes("cohortManagement"))
    return "Unavailable";
  if (!plan.limits) return plan.tier === "enterprise" ? "Custom" : "Pending";
  const n = plan.limits[key];
  return n === null
    ? "No cap set"
    : typeof n === "string"
      ? size(n)
      : n.toLocaleString("en");
}
export function Comparison({ data }: { data: Data }) {
  const [cadence, choose] = useState<"monthly" | "annual">("monthly");
  const plans = data.catalog;
  const [selection, select] = useState("");
  const selected =
    plans.find((p) => p.tier === selection) ??
    plans.find((p) => p.tier !== data.current.tier) ??
    plans[0];
  function column(plan: Plan) {
    return selected === plan ? "" : "hidden lg:table-cell";
  }
  function price(p: Plan) {
    if (p.tier === "free") return "Free forever";
    if (p.tier === "enterprise") return "Custom terms";
    const revision = p.prices.find((r) => r.cadence === cadence);
    return revision
      ? money(revision) + (cadence === "monthly" ? " / month" : " / year")
      : "Price pending";
  }
  if (plans.length < 2) return null;
  return (
    <Card
      id="compare-plans"
      tabIndex={-1}
      className="scroll-mt-24 overflow-hidden p-0 sm:p-0"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-6">
        <div className="max-w-lg">
          <h2>Compare plans</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            All plans include assessment creation, timed exams, grading and
            learner results.
          </p>
        </div>
        <div
          role="group"
          aria-label="Billing interval"
          className="flex rounded-xl border border-border bg-background p-1"
        >
          {(["monthly", "annual"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={v === cadence}
              onClick={() => choose(v)}
              className="min-h-9 rounded-lg px-4 text-sm font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-sm"
            >
              {v === "monthly" ? "Monthly" : "Annual"}
            </button>
          ))}
        </div>
      </div>
      {plans.some((p) => p.proposed) && (
        <p className="mx-5 mb-4 rounded-lg bg-accent px-3 py-2.5 text-sm leading-5 text-foreground sm:mx-6">
          Development preview · Paid features are proposed. Prices and limits
          await approval. Live checkout is off.
        </p>
      )}
      <label className="mx-5 mb-4 grid gap-2 text-sm font-medium lg:hidden">
        View plan
        <select
          className={control}
          value={selected?.tier}
          onChange={(event) => select(event.target.value)}
        >
          {plans.map((plan) => (
            <option key={plan.tier} value={plan.tier}>
              {names[plan.tier]}
            </option>
          ))}
        </select>
      </label>
      <div
        role="region"
        aria-label="Plan comparison"
        tabIndex={0}
        className="relative overflow-x-auto"
      >
        <table className="w-full table-fixed border-collapse text-center text-sm lg:table-auto lg:[&_th]:min-w-36">
          <caption className="sr-only">
            Available features and limits by plan, {cadence} billing
          </caption>
          <thead>
            <tr className="border-y border-border">
              <th
                scope="col"
                className="sticky left-0 bg-card px-4 py-4 text-left font-medium text-muted-foreground"
              >
                Plan
              </th>
              {plans.map((p) => (
                <th
                  scope="col"
                  key={p.tier}
                  className={"bg-background px-2 py-4 align-top " + column(p)}
                >
                  <span className="block text-base font-semibold">
                    {names[p.tier]}
                  </span>
                  <span className="mt-1 block text-xs font-normal text-muted-foreground">
                    {price(p)}
                  </span>
                  {p.tier === data.current.tier && (
                    <span className="mt-2 inline-flex rounded-full bg-accent px-2 py-1 text-xs font-medium text-primary">
                      Current
                    </span>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {features.map(([label, has]) => (
              <tr key={label}>
                <th
                  scope="row"
                  className="sticky left-0 bg-card p-3 text-left font-medium sm:px-5"
                >
                  {label}
                </th>
                {plans.map((p) => (
                  <td key={p.tier} className={column(p)}>
                    {has(p) ? (
                      <>
                        <Check
                          className="mx-auto text-primary"
                          size={18}
                          aria-hidden
                        />
                        <span className="sr-only">Included</span>
                      </>
                    ) : (
                      <>
                        <Minus
                          className="mx-auto text-muted-foreground"
                          size={16}
                          aria-hidden
                        />
                        <span className="sr-only">Unavailable</span>
                      </>
                    )}
                  </td>
                ))}
              </tr>
            ))}
            {limits.map(([label, key]) => (
              <tr key={key}>
                <th
                  scope="row"
                  className="sticky left-0 bg-card p-3 text-left font-medium sm:px-5"
                >
                  {label}
                </th>
                {plans.map((p) => (
                  <td
                    key={p.tier}
                    className={
                      "px-2 tabular-nums text-muted-foreground " + column(p)
                    }
                  >
                    {limit(p, key)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
