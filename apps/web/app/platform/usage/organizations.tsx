import type { usageReport } from "@proctara/contracts";
import type { z } from "zod";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { names } from "@/components/billing/plans";
import { directoryPath } from "../organizations/directory";
import { resources, Usage } from "../organizations/usage";
import { query } from "../billing-list";

type Items = z.infer<typeof usageReport>["items"];
type Item = Items[number];

function quota(item: Item) {
  const limits = item.limits;
  if (!limits) return "Unavailable";
  let status = "No limits";
  for (const [key] of resources) {
    const limit = limits[key];
    if (limit === null) continue;
    const used = BigInt(item.usage[key]);
    if (used > BigInt(limit)) return "Over limit";
    if (used === BigInt(limit)) status = "At limit";
    else if (status === "No limits") status = "Within limits";
  }
  return status;
}

function Breakdown({ item, days }: { item: Item; days: number }) {
  const facts = [
    ["Instructors", item.usage.instructors],
    ["Administrators", item.usage.admins],
    ["Monitored starts", item.monitored],
    ["Webcam starts", item.webcam],
  ] as const;
  return (
    <div className="grid min-w-0 items-start gap-5 border-t border-border bg-background p-4 sm:p-5 md:grid-cols-[2fr_3fr]">
      <div className="grid min-w-0 gap-4">
        <div>
          <h3 className="text-sm font-semibold">Organization ID</h3>
          <p className="mt-1 font-mono text-xs wrap-anywhere text-muted-foreground">
            {item.id}
          </p>
        </div>
        <dl className="grid gap-2 text-sm">
          {facts.map(([key, value]) => (
            <div key={key} className="flex flex-wrap justify-between gap-1">
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="font-semibold tabular-nums">
                {value.toLocaleString("en")}
              </dd>
            </div>
          ))}
        </dl>
        <div className="grid justify-items-start text-sm font-medium text-primary">
          <a
            className="inline-flex min-h-11 items-center gap-2 hover:underline"
            href={"/platform/usage" + query({ q: item.id, days: String(days) })}
          >
            View activity <span className="sr-only">for {item.name}</span>
            <ArrowUpRight size={15} aria-hidden />
          </a>
          <a
            className="inline-flex min-h-11 items-center gap-2 hover:underline"
            href={directoryPath + "/" + item.id}
          >
            Organization details{" "}
            <span className="sr-only">for {item.name}</span>
            <ArrowUpRight size={15} aria-hidden />
          </a>
        </div>
      </div>
      <Usage org={item} />
    </div>
  );
}

const columns = "lg:grid-cols-[minmax(0,2fr)_1fr_1fr_1fr_1.3fr_1.2fr_1rem]";
export function Organizations({ items, days }: { items: Items; days: number }) {
  return (
    <>
      <div
        aria-hidden
        className={
          "hidden gap-3 border-b border-border bg-background px-5 py-3 text-right text-xs font-medium text-muted-foreground lg:grid " +
          columns
        }
      >
        <span className="text-left">Organization</span>
        <span>Learners</span>
        <span>Assessments</span>
        <span>Starts</span>
        <span>Storage (bytes)</span>
        <span>Current limits</span>
      </div>
      <ul aria-label="Organization usage" className="divide-y divide-border">
        {items.map((item) => {
          const status = quota(item);
          const values = [
            ["Learners", item.usage.learners],
            ["Assessments", item.usage.assessments],
            ["Starts", item.starts],
            ["Storage (bytes)", item.usage.storage],
          ] as const;
          return (
            <li key={item.id}>
              <details className="group">
                <summary
                  className={
                    "grid cursor-pointer grid-cols-2 items-center gap-3 p-4 text-sm hover:bg-background sm:px-5 lg:text-right " +
                    columns
                  }
                >
                  <span className="col-span-full grid min-w-0 gap-1 text-left lg:col-span-1">
                    <span className="font-semibold wrap-anywhere">
                      {item.name}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {names[item.tier]}
                    </span>
                  </span>
                  {values.map(([key, value]) => (
                    <span key={key} className="grid gap-0.5">
                      <span className="text-xs text-muted-foreground lg:sr-only">
                        {key}
                      </span>
                      <span className="font-medium wrap-anywhere tabular-nums">
                        {BigInt(value).toLocaleString("en")}
                      </span>
                    </span>
                  ))}
                  <span
                    className={
                      "text-xs font-medium " +
                      (status === "Over limit"
                        ? "text-destructive"
                        : status === "At limit"
                          ? "text-primary"
                          : "text-muted-foreground")
                    }
                  >
                    {status}
                  </span>
                  <ChevronDown
                    size={16}
                    className="justify-self-end text-muted-foreground group-open:rotate-180"
                    aria-hidden
                  />
                </summary>
                <Breakdown item={item} days={days} />
              </details>
            </li>
          );
        })}
      </ul>
    </>
  );
}
