import { platformOrganization } from "@proctara/contracts";
import { AccessControls } from "./access-controls";
import { AccessBadge, accessLabels } from "../directory";
import { ArrowLeft, Building2, Gauge, Users } from "lucide-react";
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
type Organization = z.infer<typeof platformOrganization>;
const resources = [
  ["members", "Active members"],
  ["concurrentAttempts", "Live exam attempts"],
  ["assessments", "Assessments"],
  ["questions", "Question bank items"],
  ["cohorts", "Cohorts"],
  ["storage", "Storage (bytes)"],
] as const;

function Usage({ org }: { org: Organization }) {
  return (
    <Card>
      <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <Gauge size={19} className="text-primary" aria-hidden />
        Usage and limits
      </h2>
      <div
        className="mt-5 grid grid-cols-[1.4fr_1fr_1fr] gap-3 border-b border-border pb-3 text-right text-xs font-medium text-muted-foreground"
        aria-hidden
      >
        <span className="text-left">Resource</span>
        <span>Used</span>
        <span>Plan limit</span>
      </div>
      <dl className="divide-y divide-border">
        {resources.map(([key, label]) => {
          const used = BigInt(org.usage[key]);
          const limit = org.limits?.[key];
          const exceeded = limit != null && used > BigInt(limit);
          return (
            <div
              key={key}
              className="grid grid-cols-[1.4fr_1fr_1fr] items-baseline gap-3 py-4 text-sm wrap-anywhere"
            >
              <dt className="font-medium">{label}</dt>
              <dd className="text-right font-semibold tabular-nums">
                <span className="sr-only">Used </span>
                {number.format(used)}
              </dd>
              <dd className="text-right text-muted-foreground tabular-nums">
                <span className="sr-only">Plan limit </span>
                {limit === undefined
                  ? "Unavailable"
                  : limit === null
                    ? "No limit"
                    : number.format(BigInt(limit))}
              </dd>
              {exceeded && (
                <dd className="col-span-3 text-xs font-medium text-destructive">
                  Above the current limit
                </dd>
              )}
            </div>
          );
        })}
      </dl>
      <div className="mt-3 rounded-xl bg-background p-4 text-sm">
        <p className="flex flex-wrap items-center justify-between gap-2 font-medium">
          Proctoring storage{" "}
          <span className="wrap-anywhere tabular-nums">
            {number.format(BigInt(org.usage.evidenceBytes))} bytes
          </span>
        </p>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          Included in total storage. Evidence files are private.
        </p>
      </div>
    </Card>
  );
}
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
