import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { Eye, Search, ClipboardList } from "lucide-react";
import { oversightPage, oversightQuery } from "@proctara/contracts";
import { command } from "@/lib/identity";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { control, toolsRow } from "@/components/ui/styles";

const filters = oversightQuery.omit({ after: true });
export function Oversight({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const [query, setQuery] = useState<z.output<typeof oversightQuery>>({
    status: "all",
  });
  const { register, handleSubmit, reset } = useForm<
    z.input<typeof filters>,
    unknown,
    z.output<typeof filters>
  >({
    resolver: zodResolver(filters),
    defaultValues: { q: "", status: "all" },
  });
  const list = useQuery({
    queryKey: ["assessment-oversight", organizationId, userId, query],
    queryFn: async () => {
      const search = new URLSearchParams({ status: query.status });
      if (query.q) search.set("q", query.q);
      if (query.after) search.set("after", query.after);
      return oversightPage.parse(
        await command(
          "organization/assessments?" + search,
          "GET",
          undefined,
          organizationId,
        ),
      );
    },
  });
  const result = list.data;
  return (
    <Card className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>Organization assessments</h2>
        <span className="inline-flex items-center gap-2 rounded-full bg-accent px-3 py-1 text-xs font-medium text-primary">
          <Eye size={15} />
          Read only
        </span>
      </div>
      <form
        className="grid min-w-0 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto] [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-sm [&_label]:font-medium"
        onSubmit={handleSubmit((v) => setQuery(v))}
      >
        <label>
          Search assessments
          <input
            className={control}
            maxLength={100}
            placeholder="Title or instructor"
            {...register("q")}
          />
        </label>
        <label>
          Status
          <select className={control} {...register("status")}>
            <option value="all">All statuses</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <div className={toolsRow}>
          <Button type="submit" variant="primary">
            <Search size={15} />
            Search
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              reset();
              setQuery({ status: "all" });
            }}
          >
            Clear
          </Button>
        </div>
      </form>
      {list.isPending && <p role="status">Loading assessments…</p>}
      {list.error && <p role="alert">{list.error.message}</p>}
      {result && !list.error && (
        <>
          {!result.items.length ? (
            <p className="border-t border-border py-8 text-center">
              {query.q || query.status !== "all"
                ? "No matching assessments. Try another title, instructor or status."
                : "No assessments yet."}
            </p>
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {result.items.map((row) => (
                <li
                  className="grid min-w-0 items-center gap-3 py-5 sm:grid-cols-[minmax(0,1fr)_auto_10rem]"
                  key={row.id}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="rounded-lg bg-accent p-2.5 text-primary">
                      <ClipboardList size={18} />
                    </span>
                    <div className="min-w-0 wrap-anywhere">
                      <h3>{row.title}</h3>
                      <p>{row.instructor}</p>
                    </div>
                  </div>
                  <span className="justify-self-start rounded-full border border-border px-3 py-1 text-xs font-semibold capitalize">
                    {row.status}
                  </span>
                  <div className="text-sm sm:text-right">
                    {row.latest ? (
                      <>
                        <strong>Version {row.latest.number}</strong>
                        <p>
                          {row.latest.questionCount}{" "}
                          {row.latest.questionCount === 1
                            ? "question"
                            : "questions"}{" "}
                          ·{" "}
                          {new Date(
                            row.latest.publishedAt,
                          ).toLocaleDateString()}
                        </p>
                      </>
                    ) : (
                      <p>Never published</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className={toolsRow}>
            {query.after && (
              <Button onClick={() => setQuery({ ...query, after: undefined })}>
                First page
              </Button>
            )}
            {result.next && (
              <Button
                onClick={() =>
                  setQuery({ ...query, after: result.next ?? undefined })
                }
              >
                Next page
              </Button>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
