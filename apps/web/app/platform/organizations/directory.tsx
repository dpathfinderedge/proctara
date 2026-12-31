import {
  directoryQuery,
  type organizationAccess,
  type platformState,
} from "@proctara/contracts";
import { notFound } from "next/navigation";
import type { z } from "zod";

export type Search = Record<string, string | string[] | undefined>;
export function readFilters(search: Search) {
  const parsed = directoryQuery.safeParse(search);
  if (!parsed.success) notFound();
  return parsed.data;
}

export function queryString(filters: z.infer<typeof directoryQuery>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (
      !value ||
      (key === "page" && value === "1") ||
      (key === "sort" && value === "name") ||
      ((key === "tier" || key === "state" || key === "access") &&
        value === "all")
    )
      continue;
    query.set(key, value);
  }
  return query.size ? "?" + query.toString() : "";
}
export const directoryPath = "/platform/organizations";
type Access = z.infer<typeof organizationAccess>;
export const accessLabels: Record<Access, string> = {
  active: "Active",
  suspended: "Suspended",
  emergency: "Emergency suspension",
};
export function AccessBadge({ access }: { access: Access }) {
  return (
    <span
      className={
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium " +
        (access === "active"
          ? "bg-success-soft text-success"
          : "bg-destructive-soft text-destructive")
      }
    >
      <span className="size-1.5 shrink-0 rounded-full bg-current" aria-hidden />
      {accessLabels[access]}
    </span>
  );
}
export const day = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
type State = z.infer<typeof platformState>;
export const statuses: Record<State, string> = {
  free: "Free",
  manual: "Manual",
  trial: "Trial",
  active: "Active paid",
  pastDue: "Past due",
  cancelling: "Cancelling",
};
export function Status({ state }: { state: State }) {
  const color =
    state === "pastDue"
      ? "bg-destructive-soft text-destructive"
      : state === "trial" || state === "manual"
        ? "bg-accent text-primary"
        : state === "active"
          ? "bg-success-soft text-success"
          : "bg-background text-foreground ring-1 ring-inset ring-border";
  return (
    <span
      className={
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium " +
        color
      }
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {statuses[state]}
    </span>
  );
}
