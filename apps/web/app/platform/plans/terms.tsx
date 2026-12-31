import {
  formatBillingAmount,
  type planCapability,
  type planTerms,
} from "@proctara/contracts";
import { Check, Minus } from "lucide-react";
import type { z } from "zod";
import { display } from "../limit-fields";
import { resources } from "../organizations/usage";

export const labels: Record<z.infer<typeof planCapability>, string> = {
  cohortManagement: "Cohort management",
  browserProctoring: "Browser monitoring",
  webcamProctoring: "Webcam evidence",
  reportExports: "Report exports",
};
type Terms = z.infer<typeof planTerms>;
export function options(terms: Terms) {
  return [
    { label: "Question bank imports", included: terms.bankImports },
    ...Object.entries(labels).map(([key, label]) => ({
      label,
      included: terms.capabilities.some((c) => c === key),
    })),
  ];
}
export function Features({ terms }: { terms: Terms }) {
  return (
    <ul className="mt-3 divide-y divide-border">
      {options(terms).map(({ label, included }) => (
        <li
          key={label}
          className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
        >
          {label}
          <span
            className={
              "inline-flex items-center gap-1.5 text-xs font-medium " +
              (included ? "text-success" : "text-muted-foreground")
            }
          >
            {included ? (
              <Check size={15} aria-hidden />
            ) : (
              <Minus size={15} aria-hidden />
            )}
            {included ? "Included" : "Excluded"}
          </span>
        </li>
      ))}
    </ul>
  );
}
type Price = Parameters<typeof formatBillingAmount>[0] & {
  cadence: "monthly" | "annual";
};
export function Changes({
  previous,
  revised,
  price,
}: {
  previous: Terms;
  revised: Terms;
  price: Price | null;
}) {
  const initial = options(previous);
  const values = [
    ...options(revised).flatMap(({ label, included }, index) =>
      initial[index]?.included === included
        ? []
        : [{ label, text: included ? "Enable" : "Disable" }],
    ),
    ...resources.flatMap(([key, label]) =>
      previous.limits[key] === revised.limits[key]
        ? []
        : [
            {
              label,
              text:
                display(previous.limits[key]) +
                " → " +
                display(revised.limits[key]),
            },
          ],
    ),
    ...(price
      ? [
          {
            label:
              price.cadence === "monthly"
                ? "Monthly proposal"
                : "Annual proposal",
            text: formatBillingAmount(price),
          },
        ]
      : []),
  ];
  return (
    <dl className="divide-y divide-border rounded-xl bg-background px-4 text-sm">
      {values.map(({ label, text }) => (
        <div
          key={label}
          className="flex flex-wrap items-baseline justify-between gap-2 py-3"
        >
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium wrap-anywhere tabular-nums">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
