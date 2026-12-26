import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { type performanceMetrics } from "@proctara/contracts";
import type { z } from "zod";
import { Card } from "@/components/ui/card";

type Metrics = z.infer<typeof performanceMetrics>;
const percent = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 1,
});
export function rate(part: number, total: number) {
  return total ? percent.format(part / total) : "—";
}
const ranges = ["0–<20%", "20–<40%", "40–<60%", "60–<80%", "80–100%"];
export function Summary({ data: d }: { data: Metrics }) {
  const bars = d.bands.map((count, index) => ({ range: ranges[index], count }));
  const cards = [
    [
      "Participation",
      rate(d.started, d.eligible),
      d.started + " of " + d.eligible + " started",
    ],
    [
      "Completion",
      rate(d.completed, d.eligible),
      d.completed + " of " + d.eligible + " submitted",
    ],
    [
      "Average score",
      d.average === null ? "—" : d.average + "%",
      d.graded + " finalized scores",
    ],
    [
      "Pass rate",
      rate(d.passed, d.assessed),
      d.assessed
        ? d.passed + " of " + d.assessed + " passed"
        : "No grades with a pass threshold",
    ],
  ];
  return (
    <div className="grid min-w-0 gap-4">
      <dl className="grid grid-cols-2 gap-y-5 rounded-2xl border border-border bg-card py-5 lg:grid-cols-4">
        {cards.map(([name, value, caption]) => (
          <div
            key={name}
            className="px-4 even:border-l even:border-border sm:px-6 lg:border-l lg:border-border lg:first:border-0"
          >
            <dt className="text-sm font-medium text-muted-foreground">
              {name}
            </dt>
            <dd className="my-1 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
              {value}
            </dd>
            <dd className="text-xs text-muted-foreground">{caption}</dd>
          </div>
        ))}
      </dl>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1.8fr)_minmax(280px,1fr)]">
        <Card>
          <h2>Score distribution</h2>
          <p className="text-sm">
            Highest finalized score per learner on each assignment
          </p>
          {d.graded ? (
            <>
              <div aria-hidden="true" className="mt-5 h-48 min-w-0 text-xs">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={bars}
                    layout="vertical"
                    accessibilityLayer={false}
                    margin={{ top: 0, right: 30, bottom: 0, left: 0 }}
                  >
                    <CartesianGrid
                      horizontal={false}
                      stroke="var(--line)"
                      strokeDasharray="3 4"
                    />
                    <XAxis
                      type="number"
                      allowDecimals={false}
                      tickCount={Math.min(5, Math.max(...d.bands) + 1)}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "var(--muted)" }}
                    />
                    <YAxis
                      type="category"
                      dataKey="range"
                      width={72}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: "var(--ink)" }}
                    />
                    <Tooltip
                      cursor={{ fill: "var(--tint)" }}
                      contentStyle={{
                        backgroundColor: "var(--surface)",
                        borderColor: "var(--line)",
                        borderRadius: 10,
                      }}
                    />
                    <Bar
                      dataKey="count"
                      name="Scores"
                      fill="var(--primary)"
                      barSize={17}
                      radius={[0, 5, 5, 0]}
                      isAnimationActive={false}
                      label={{ position: "right", fill: "var(--ink)" }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ul className="sr-only">
                {bars.map((b) => (
                  <li key={b.range}>
                    {b.range} · {b.count} scores
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-6 rounded-lg bg-background p-4 text-sm">
              The distribution appears after the first grade is finalized.
            </p>
          )}
        </Card>
        <Card>
          <h2>Attempt activity</h2>
          <p className="text-sm">Includes repeat attempts</p>
          <dl className="mt-3 divide-y divide-border text-sm">
            {(
              [
                ["Total attempts", d.attempts],
                ["Awaiting grading", d.pending],
                ["Flagged attempts", d.flagged],
              ] as const
            ).map(
              ([label, count]) =>
                count !== null && (
                  <div
                    className="flex items-center justify-between gap-3 py-3"
                    key={label}
                  >
                    <dt>{label}</dt>
                    <dd className="text-lg font-semibold tabular-nums">
                      {count}
                    </dd>
                  </div>
                ),
            )}
          </dl>
          {d.flagged !== null && (
            <p className="mt-2 text-xs leading-5">
              Flags count attempts with a recorded signal other than a webcam
              snapshot. Each flag needs context before drawing conclusions.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
