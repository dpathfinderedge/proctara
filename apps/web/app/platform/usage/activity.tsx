"use client";

import { useState } from "react";
import type { usageReport } from "@proctara/contracts";
import type { z } from "zod";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronDown, ChartNoAxesColumn } from "lucide-react";
import { Card } from "@/components/ui/card";

type Daily = z.infer<typeof usageReport>["daily"];
const metrics = [
  ["starts", "All starts"],
  ["monitored", "Monitored"],
  ["webcam", "Webcam"],
] as const;
const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const compact = new Intl.NumberFormat("en", { notation: "compact" });
function label(date: string) {
  return day.format(new Date(date));
}

export function Activity({ daily }: { daily: Daily }) {
  const [[metric, name], setMetric] = useState<(typeof metrics)[number]>(
    metrics[0],
  );
  const peak = Math.max(...daily.map((row) => row[metric]));
  const first = daily[0];
  const last = daily.at(-1);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold tracking-tight">Exam activity</h2>
        {first && last && (
          <p className="text-xs text-muted-foreground">
            {label(first.date)} – {label(last.date)} · UTC
          </p>
        )}
      </div>
      <div
        role="group"
        aria-label="Daily activity metric"
        className="mt-4 grid grid-cols-3 gap-1 rounded-xl bg-background p-1"
      >
        {metrics.map((option) => (
          <button
            type="button"
            key={option[0]}
            aria-pressed={option[0] === metric}
            onClick={() => setMetric(option)}
            className="grid gap-1 rounded-lg border border-transparent px-1.5 py-2 text-left text-muted-foreground hover:text-foreground aria-pressed:border-border aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-xs sm:px-4"
          >
            <span className="text-xs font-medium sm:text-sm">{option[1]}</span>
            <span className="text-lg font-semibold wrap-anywhere tabular-nums sm:text-2xl">
              {daily
                .reduce((n, row) => n + row[option[0]], 0)
                .toLocaleString("en")}
            </span>
          </button>
        ))}
      </div>
      {peak ? (
        <div className="mt-5 h-48 min-w-0 text-xs" aria-hidden="true">
          {/* Bound the previous chart width while the resize observer measures the new one. */}
          <ResponsiveContainer
            className="@container"
            width="100%"
            height="100%"
          >
            <BarChart
              className="max-w-[100cqi]"
              data={daily}
              accessibilityLayer={false}
              margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
            >
              <CartesianGrid
                vertical={false}
                stroke="var(--line)"
                strokeDasharray="3 4"
              />
              <XAxis
                dataKey="date"
                tickFormatter={label}
                axisLine={false}
                tickLine={false}
                tickMargin={8}
                minTickGap={16}
                interval="preserveStartEnd"
                tick={{ fill: "var(--muted)" }}
              />
              <YAxis
                allowDecimals={false}
                width={36}
                tickFormatter={(value) => compact.format(value)}
                tickCount={Math.min(5, peak + 1)}
                tickLine={false}
                axisLine={false}
                tick={{ fill: "var(--muted)" }}
              />
              <Tooltip
                cursor={{ fill: "var(--tint)" }}
                isAnimationActive={false}
                labelFormatter={(value) => label(String(value))}
                contentStyle={{
                  borderRadius: 10,
                  backgroundColor: "var(--surface)",
                  borderColor: "var(--line)",
                }}
              />
              <Bar
                dataKey={metric}
                name={name}
                fill="var(--primary)"
                maxBarSize={32}
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <p
          role="status"
          className="mt-5 grid h-48 place-content-center justify-items-center gap-2 text-sm text-muted-foreground"
        >
          <ChartNoAxesColumn aria-hidden size={22} />
          {metric === "starts"
            ? "No exam starts in this period."
            : metric === "monitored"
              ? "No monitored starts in this period."
              : "No webcam starts in this period."}
        </p>
      )}
      <p className="mt-3 text-xs leading-5 text-muted-foreground">
        Each attempt counts once on its start date. Monitored starts include
        webcam. Today is still in progress.
      </p>
      <details className="group mt-3 border-t border-border">
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 pt-2 text-sm font-medium text-primary">
          Daily figures{" "}
          <ChevronDown
            aria-hidden
            size={16}
            className="group-open:rotate-180"
          />
        </summary>
        <div
          className="max-h-72 overflow-auto"
          tabIndex={0}
          role="region"
          aria-label="Daily activity"
        >
          <table className="w-full text-right text-xs tabular-nums sm:text-sm">
            <caption className="sr-only">Daily exam starts by UTC date</caption>
            <thead className="sticky top-0 bg-card text-muted-foreground">
              <tr>
                <th scope="col" className="py-2 text-left font-medium">
                  UTC
                </th>
                {metrics.map(([key, title]) => (
                  <th scope="col" key={key} className="py-2 font-medium">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...daily].reverse().map((row) => (
                <tr key={row.date} className="border-t border-border">
                  <th scope="row" className="py-2 text-left font-medium">
                    <time dateTime={row.date}>{label(row.date)}</time>
                  </th>
                  {metrics.map(([key]) => (
                    <td key={key} className="py-2">
                      {row[key].toLocaleString("en")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}
