import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type Table,
} from "@tanstack/react-table";
import type { comparison, reportGroup } from "@proctara/contracts";
import type { z } from "zod";
import { ListFilterPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { rate } from "./summary";

type Row = z.infer<typeof comparison>;
export type Group = z.infer<typeof reportGroup>;
export const headings = {
  assessment: "Assessment version",
  cohort: "Cohort",
  instructor: "Instructor",
  learner: "Learner",
  month: "Start month",
  question: "Question outcomes",
};
const measures: ColumnDef<Row>[] = [
  { header: "Eligible", accessorKey: "eligible" },
  { header: "Started", accessorKey: "started" },
  { header: "Submitted", accessorKey: "completed" },
  { header: "Completion", accessorFn: (r) => rate(r.completed, r.eligible) },
  { header: "Graded", accessorKey: "graded" },
  {
    header: "Average",
    accessorFn: (r) => (r.average === null ? "—" : r.average + "%"),
  },
  { header: "Pass rate", accessorFn: (r) => rate(r.passed, r.assessed) },
];
export function ComparisonTable({
  group,
  rows,
  choose,
}: {
  group: Group;
  rows: Row[];
  choose: (row: Row) => void;
}) {
  const filterable = group === "assessment" || group === "cohort";
  const columns: ColumnDef<Row>[] = [
    {
      id: "label",
      header: headings[group],
      cell: ({ row }) =>
        filterable ? (
          <Button
            variant="ghost"
            className="h-auto min-w-0 justify-start px-0 text-left"
            aria-label={"Filter by " + row.original.label}
            onClick={() => choose(row.original)}
          >
            <span className="wrap-anywhere">{row.original.label}</span>
            <ListFilterPlus size={15} className="shrink-0" />
          </Button>
        ) : (
          row.original.label
        ),
    },
    ...measures,
  ];
  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    getRowId: (r) => r.id,
  });
  return (
    <ReportTable
      table={table}
      caption={"Performance by " + headings[group].toLowerCase()}
    />
  );
}

export function ReportTable<T>({
  table,
  caption,
}: {
  table: Table<T>;
  caption: string;
}) {
  return (
    <div
      className="min-w-0 overflow-x-auto"
      tabIndex={0}
      role="region"
      aria-label="Comparison data"
    >
      <table className="w-full text-right text-sm tabular-nums max-md:block">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-background text-xs text-muted-foreground max-md:sr-only">
          {table.getHeaderGroups().map((header) => (
            <tr key={header.id}>
              {header.headers.map((h) => (
                <th
                  key={h.id}
                  scope="col"
                  className="px-3 py-3 font-medium whitespace-nowrap first:pl-5 first:text-left last:pr-5"
                >
                  {flexRender(h.column.columnDef.header, h.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody className="divide-y divide-border max-md:block">
          {table.getRowModel().rows.map((row) => (
            <tr
              key={row.id}
              className="hover:bg-background/60 max-md:grid max-md:grid-cols-2 max-md:gap-3 max-md:p-5"
            >
              {row.getVisibleCells().map((cell, i) =>
                i === 0 ? (
                  <th
                    scope="row"
                    className="min-w-40 text-left font-semibold wrap-anywhere max-md:col-span-full md:max-w-72 md:py-3 md:pl-5"
                    key={cell.id}
                  >
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </th>
                ) : (
                  <td
                    key={cell.id}
                    className="max-md:text-left md:px-3 md:py-4 md:last:pr-5"
                  >
                    <span
                      aria-hidden="true"
                      className="block text-xs text-muted-foreground md:hidden"
                    >
                      {typeof cell.column.columnDef.header === "string" &&
                        cell.column.columnDef.header}
                    </span>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
