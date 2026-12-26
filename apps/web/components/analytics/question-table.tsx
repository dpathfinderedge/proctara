import {
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";
import type { questionOutcome } from "@proctara/contracts";
import type { z } from "zod";
import { types } from "@/components/assessments/question-sheet";
import { QuestionText } from "@/components/ui/question-text";
import { ReportTable } from "./comparison-table";

type Question = z.infer<typeof questionOutcome>;

function PublishedQuestion({ item }: { item: Question }) {
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-md bg-accent px-2 py-1 text-xs font-semibold text-primary">
          Q{item.number}
        </span>
        <span className="text-xs font-medium text-muted-foreground">
          {types[item.type]}
        </span>
      </div>
      {item.prompt && (
        <div className="font-medium">
          <QuestionText prompt={item.prompt} />
        </div>
      )}
    </div>
  );
}

const columns: ColumnDef<Question>[] = [
  {
    header: "Question",
    cell: ({ row }) => <PublishedQuestion item={row.original} />,
  },
  { header: "Answered", accessorKey: "answered" },
  { header: "Omitted", accessorKey: "omitted" },
  { header: "Full marks", accessorKey: "full" },
  { header: "Partial", accessorKey: "partial" },
  { header: "Zero", accessorKey: "zero" },
  {
    header: "Average",
    cell: ({ row }) => {
      const { average } = row.original;
      return average === null ? (
        "—"
      ) : (
        <div className="grid gap-1.5 md:justify-items-end">
          <span className="font-semibold">{average}%</span>
          <div
            aria-hidden="true"
            className="h-1.5 w-20 overflow-hidden rounded-full bg-accent"
          >
            <div
              className="h-full rounded-full bg-primary"
              style={{ width: average + "%" }}
            />
          </div>
        </div>
      );
    },
  },
];

export function QuestionTable({ rows }: { rows: Question[] }) {
  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    getRowId: (r) => String(r.number),
  });
  return (
    <ReportTable table={table} caption="Question outcomes in published order" />
  );
}
