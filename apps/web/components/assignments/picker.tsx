import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { learnerPage, cohortPage } from "@proctara/contracts";
import { apiRequest, command } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { control, check, toolsRow } from "@/components/ui/styles";
export type Scope = { userId: string; organizationId: string };
export function Picker({
  userId,
  organizationId,
  kind,
  assignmentId,
  ids,
  change,
}: Scope & {
  kind: "learners" | "cohorts";
  assignmentId?: string;
  ids: string[];
  change: (ids: string[]) => void;
}) {
  const [q, search] = useState("");
  const [after, page] = useState<string | null>(null);
  const { data, error, isPending } = useQuery({
    queryKey: ["pick", assignmentId, userId, organizationId, kind, q, after],
    gcTime: 0,
    queryFn: async () => {
      const query =
        "?q=" + encodeURIComponent(q) + (after ? "&after=" + after : "");
      const result = assignmentId
        ? await apiRequest(
            "assignments/" + assignmentId + "/candidates" + query,
            "GET",
            undefined,
            organizationId,
          )
        : await command(
            (kind === "learners" ? "cohorts/eligible-learners" : "cohorts") +
              query,
            "GET",
            undefined,
            organizationId,
          );
      return kind === "learners"
        ? learnerPage.parse(result)
        : cohortPage.parse(result);
    },
  });
  return (
    <div className="grid min-w-0 gap-3">
      <input
        aria-label={"Search " + kind}
        placeholder={"Search " + kind}
        type="search"
        maxLength={100}
        value={q}
        className={control}
        onChange={(e) => {
          search(e.target.value);
          page(null);
        }}
      />
      {isPending && <p role="status">Finding {kind}…</p>}
      {error && <p role="alert">{error.message}</p>}
      {data && !data.items.length && <p>No matching {kind}.</p>}
      <div className="max-h-64 divide-y divide-border overflow-auto">
        {data?.items.map((row) => (
          <label
            key={row.id}
            className="cursor-pointer rounded-md p-2 hover:bg-muted"
          >
            <input
              className={check}
              type="checkbox"
              checked={ids.includes(row.id)}
              disabled={ids.length >= 500 && !ids.includes(row.id)}
              onChange={(e) =>
                change(
                  e.target.checked
                    ? [...ids, row.id]
                    : ids.filter((id) => id !== row.id),
                )
              }
            />
            <span className="wrap-anywhere">
              {row.name}
              <span className="block text-xs font-normal text-muted-foreground">
                {"email" in row
                  ? row.email
                  : row.memberCount + " eligible learners"}
              </span>
            </span>
          </label>
        ))}
      </div>
      <div className={toolsRow}>
        {after && (
          <Button variant="ghost" onClick={() => page(null)}>
            First page
          </Button>
        )}
        {data?.next && (
          <Button variant="secondary" onClick={() => page(data.next)}>
            More {kind}
          </Button>
        )}
        {!!ids.length && (
          <Button variant="ghost" onClick={() => change([])}>
            Clear {kind}
          </Button>
        )}
      </div>
    </div>
  );
}
