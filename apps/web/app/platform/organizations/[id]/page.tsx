import { platformOrganization } from "@proctara/contracts";
import { AccessControls } from "./access-controls";
import { AccessBadge, accessLabels } from "../directory";
import { ArrowLeft, ArrowRight, Building2, Users } from "lucide-react";
import { Usage } from "../usage";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Card } from "@/components/ui/card";
import { protectedRead } from "@/lib/current-user";
import {
  day,
  directoryPath,
  queryString,
  readFilters,
  Status,
  type Search,
} from "../directory";

const timestamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
const number = new Intl.NumberFormat("en");

export default async function OrganizationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Search>;
}) {
  const [route, search] = await Promise.all([params, searchParams]);
  const id = z.uuid().safeParse(route.id);
  if (!id.success) notFound();
  const filters = readFilters(search);
  const org = await protectedRead(
    "platform/organizations/" + id.data,
    platformOrganization,
  );
  if (!org) notFound();
  const facts = [
    ["Plan", org.tier.charAt(0).toUpperCase() + org.tier.slice(1)],
    [
      "Access until",
      org.periodEnd
        ? timestamp.format(new Date(org.periodEnd)) + " UTC"
        : "No end date",
    ],
    ["Created", day.format(new Date(org.createdAt))],
    ["Time zone", org.timezone],
    ["Admin 2FA policy", org.requireAdminMfa ? "Required" : "Optional"],
  ];
  return (
    <>
      <header>
        <a
          href={directoryPath + queryString(filters)}
          className="mb-3 inline-flex min-h-9 items-center gap-2 text-sm font-medium text-primary hover:underline"
        >
          <ArrowLeft size={16} aria-hidden />
          Back to organizations
        </a>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="min-w-0 text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">
            {org.name}
          </h1>
          <AccessBadge access={org.access} />
        </div>
        <p className="mt-2 font-mono text-xs wrap-anywhere text-muted-foreground sm:text-sm">
          <span className="sr-only">Organization ID </span>
          {org.id}
        </p>
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[2fr_3fr]">
        <div className="grid min-w-0 gap-5">
          <Card>
            <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <Building2 size={18} aria-hidden className="text-primary" />
              Workspace details
            </h2>
            <dl className="mt-5 grid gap-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="text-muted-foreground">Subscription</dt>
                <dd>
                  <Status state={org.state} />
                </dd>
              </div>
              {facts.map(([label, value]) => (
                <div
                  key={label}
                  className="flex flex-wrap justify-between gap-2"
                >
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-medium wrap-anywhere">{value}</dd>
                </div>
              ))}
            </dl>
            <a
              href={
                directoryPath +
                "/" +
                org.id +
                "/subscriptions" +
                queryString(filters)
              }
              className="mt-5 flex min-h-10 items-center justify-between gap-2 border-t border-border pt-4 text-sm font-semibold text-primary hover:underline"
            >
              Subscription and history <ArrowRight size={16} aria-hidden />
            </a>
            <a
              href={"/platform/usage?q=" + org.id}
              className="mt-2 flex min-h-10 items-center justify-between gap-2 text-sm font-semibold text-primary hover:underline"
            >
              Usage and activity <ArrowRight size={16} aria-hidden />
            </a>
            <a
              href={"/platform/support/" + org.id}
              className="mt-2 flex min-h-10 items-center justify-between gap-2 text-sm font-semibold text-primary hover:underline"
            >
              Investigate an issue <ArrowRight size={16} aria-hidden />
            </a>
            <a
              href={"/platform/audit?q=" + org.id}
              className="mt-2 flex min-h-10 items-center justify-between gap-2 text-sm font-semibold text-primary hover:underline"
            >
              Platform audit logs <ArrowRight size={16} aria-hidden />
            </a>
          </Card>
          <Card>
            <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <Users size={19} aria-hidden className="text-primary" />
              Active members
            </h2>
            <dl className="mt-5 grid grid-cols-3 gap-2">
              {(
                [
                  ["Admins", org.usage.admins],
                  ["Instructors", org.usage.instructors],
                  ["Learners", org.usage.learners],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex flex-col-reverse gap-1">
                  <dt className="text-xs wrap-anywhere text-muted-foreground">
                    {label}
                  </dt>
                  <dd className="text-2xl font-semibold tracking-tight wrap-anywhere tabular-nums">
                    {number.format(value)}
                  </dd>
                </div>
              ))}
            </dl>
          </Card>
        </div>
        <Usage org={org} />
      </div>
      <Card className="space-y-4">
        <h2 className="text-lg font-semibold tracking-tight">
          Organization access
        </h2>
        <AccessControls
          review={{
            id: org.id,
            name: org.name,
            access: org.access,
            revision: org.accessRevision,
            members: org.usage.members,
            attempts: org.usage.concurrentAttempts,
          }}
        />
        {org.accessHistory.length > 0 && (
          <details className="border-t border-border pt-4">
            <summary className="cursor-pointer text-sm font-medium text-primary">
              Recent access changes
            </summary>
            <ol className="mt-2 divide-y divide-border text-sm">
              {org.accessHistory.map((entry) => (
                <li key={entry.revision} className="grid gap-1 py-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium">
                      {entry.access === "active"
                        ? "Reactivated"
                        : accessLabels[entry.access]}
                    </span>
                    <time
                      dateTime={entry.createdAt}
                      className="text-xs text-muted-foreground"
                    >
                      {timestamp.format(new Date(entry.createdAt))} UTC
                    </time>
                  </div>
                  <p className="wrap-anywhere">{entry.reason}</p>
                  <p className="text-xs text-muted-foreground">
                    Active members · {entry.members} &nbsp; Live exams ·{" "}
                    {entry.attempts}
                  </p>
                </li>
              ))}
            </ol>
          </details>
        )}
      </Card>
      <p className="text-xs text-muted-foreground">
        Updated{" "}
        <time dateTime={org.asOf}>
          {timestamp.format(new Date(org.asOf))} UTC
        </time>
      </p>
    </>
  );
}
