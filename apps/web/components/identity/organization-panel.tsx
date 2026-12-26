"use client";
import { ExportPanel } from "@/components/analytics/export-panel";
import { ActivityPanel } from "./activity";
import { Button } from "@/components/ui/button";
import { BillingOverview } from "../billing/overview";
import { pageStack, listStyles } from "@/components/ui/styles";
import { Users, Mail, Layers3, HardDrive, Activity } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  auditPage,
  dashboardResponse,
  organizationSettings,
} from "@proctara/contracts";
import { command } from "@/lib/identity";
import { Card } from "@/components/ui/card";
import { ActionForm } from "./form";
import { Cohorts, Roster } from "./cohorts";
import { Settings } from "./organization-settings";
import { Monitoring } from "../assignments/monitoring";
import { Assignments } from "../assignments/list";
import { QuestionBank } from "../assessments/question-bank";
import { Oversight } from "../assessments/oversight";
import { Drafts } from "../assessments/drafts";
export type OrganizationView =
  | "monitoring"
  | "assignments"
  | "bank"
  | "assessments"
  | "learners"
  | "cohorts"
  | "settings"
  | "billing"
  | "audit"
  | "dashboard";
export type OrganizationProps = {
  userId: string;
  organizationId: string;
  organizationName: string;
  admin: boolean;
};
export function OrganizationPanel(
  props: OrganizationProps & { view: OrganizationView; role: string },
) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 0 } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <div className={pageStack}>
        <div className="space-y-1">
          <p className="text-xs font-medium">{props.organizationName}</p>
          <h1>
            {
              {
                cohorts: "Cohorts",
                learners: "Learners",
                assessments: props.admin
                  ? "Assessment oversight"
                  : "My assessments",
                monitoring: "Live monitoring",
                assignments: "Assignments",
                bank: "Question bank",
                settings: "Organization settings",
                audit: "Audit log",
                billing: "Billing",
                dashboard: props.admin
                  ? "Organization overview"
                  : props.role === "learner"
                    ? "Learner dashboard"
                    : "Instructor dashboard",
              }[props.view]
            }
          </h1>
        </div>
        {props.view === "cohorts" && <Cohorts {...props} />}
        {props.view === "monitoring" && <Monitoring {...props} />}
        {props.view === "assignments" && <Assignments {...props} />}
        {props.view === "bank" && <QuestionBank {...props} />}
        {props.view === "assessments" &&
          (props.admin ? <Oversight {...props} /> : <Drafts {...props} />)}
        {props.view === "learners" && (
          <Card>
            <Roster {...props} editable={false} />
          </Card>
        )}
        {props.view === "settings" && <Settings {...props} />}
        {props.view === "billing" && props.admin && (
          <BillingOverview {...props} />
        )}
        {props.view === "audit" && <Audit {...props} />}
        {props.view === "dashboard" && <ActivityPanel {...props} />}
        {props.view === "dashboard" && props.admin && <Dashboard {...props} />}
      </div>
    </QueryClientProvider>
  );
}
function Dashboard(props: OrganizationProps) {
  const data = useQuery({
    queryKey: ["dashboard", props.userId, props.organizationId],
    queryFn: async () =>
      dashboardResponse.parse(
        await command(
          "organization/dashboard",
          "GET",
          undefined,
          props.organizationId,
        ),
      ),
  });
  const stats = data.data;
  return (
    <>
      <div>
        <h2>Current organization activity</h2>
        {data.isPending && <p role="status">Loading overview…</p>}
        {data.error && <p role="alert">{data.error.message}</p>}
        {stats && (
          <dl className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
            {[
              {
                name: "Active members",
                Icon: Users,
                value: stats.activeMembers,
              },
              {
                name: "Pending invitations",
                Icon: Mail,
                value: stats.pendingInvitations,
              },
              {
                name: "Active cohorts",
                Icon: Layers3,
                value: stats.activeCohorts,
                limit: stats.cohortLimit,
              },
              {
                name: "Storage reserved or used",
                Icon: HardDrive,
                value: (stats.storageUsedBytes / 1048576).toFixed(2) + " MB",
                limit:
                  stats.storageLimitBytes === null
                    ? null
                    : (stats.storageLimitBytes / 1048576).toFixed(2) + " MB",
              },
            ].map(({ name, Icon, value, limit }) => (
              <div
                className="rounded-xl border border-border bg-card p-4 sm:p-5"
                key={name}
              >
                <dt className="flex flex-col items-start gap-3 text-[13px] font-medium text-muted-foreground">
                  <span className="grid size-9 place-items-center rounded-lg bg-accent text-primary">
                    <Icon size={18} aria-hidden />
                  </span>
                  {name}
                </dt>
                <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
                  {value}
                  {limit != null && (
                    <span className="text-xs font-normal text-muted-foreground">
                      {" "}
                      / {limit}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      <Link
        href="/workspace/billing"
        className="text-sm font-medium text-primary hover:underline"
      >
        View plan and usage
      </Link>
      <Audit {...props} recent />
    </>
  );
}
function Audit({
  recent = false,
  ...props
}: OrganizationProps & { recent?: boolean }) {
  const settings = useQuery({
    queryKey: ["organization-settings", props.userId, props.organizationId],
    queryFn: async () =>
      organizationSettings.parse(
        await command(
          "organization/settings",
          "GET",
          undefined,
          props.organizationId,
        ),
      ),
  });
  const timezone = settings.data?.timezone ?? "UTC";
  const locale =
    settings.data?.dateFormat === "day-first"
      ? "en-GB"
      : settings.data?.dateFormat === "month-first"
        ? "en-US"
        : "sv-SE";
  const [filters, setFilters] = useState({
    q: "",
    action: "",
    from: "",
    to: "",
  });
  const [after, setAfter] = useState("");
  const params = new URLSearchParams(
    Object.entries({ ...filters, after }).filter(([, v]) => !!v),
  );
  const data = useQuery({
    queryKey: ["audit", props.userId, props.organizationId, filters, after],
    queryFn: async () =>
      auditPage.parse(
        await command(
          "organization/audit?" + params,
          "GET",
          undefined,
          props.organizationId,
        ),
      ),
  });
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2">
          <Activity size={18} className="text-primary" />
          {recent ? "Recent activity" : "Organization activity log"}
        </h2>
        {recent && <Link href="/workspace/audit">View audit log</Link>}
      </div>
      {!recent && (
        <>
          <p>
            Successful recorded actions, including the actor and affected
            record. Filters use UTC timestamps. Display timezone: {timezone}.
          </p>
          <ActionForm
            layout="columns"
            fields={[
              { name: "q", label: "Search action or record", min: 0, max: 100 },
              {
                name: "action",
                label: "Exact action (optional)",
                min: 0,
                max: 100,
              },
              {
                name: "from",
                label: "From UTC (optional, e.g. 2026-12-01T00:00:00Z)",
                min: 0,
              },
              { name: "to", label: "To UTC (optional)", min: 0 },
            ]}
            submit="Filter activity"
            run={async (v) => {
              setFilters({
                q: v.q ?? "",
                action: v.action ?? "",
                from: v.from ?? "",
                to: v.to ?? "",
              });
              setAfter("");
            }}
          />
        </>
      )}
      {!recent && data.data && (
        <ExportPanel
          userId={props.userId}
          organizationId={props.organizationId}
          source="audit"
          filters={Object.fromEntries(
            Object.entries(filters).filter(([, v]) => !!v),
          )}
        />
      )}
      {data.isPending && <p role="status">Loading activity…</p>}
      {data.error && <p role="alert">{data.error.message}</p>}
      {data.data && (
        <>
          <ul className={listStyles}>
            {data.data.items.slice(0, recent ? 6 : undefined).map((row) => (
              <li
                key={row.id}
                className="grid gap-1 sm:grid-cols-[1fr_auto] sm:items-center"
              >
                <div>
                  <span className="font-semibold">
                    {recent
                      ? row.action
                          .replaceAll(".", " ")
                          .replaceAll("_", " ")
                          .replace(/^./, (s) => s.toUpperCase())
                      : row.action}
                  </span>
                  <p>
                    {row.actor} ·{" "}
                    {new Intl.DateTimeFormat(locale, {
                      timeZone: timezone,
                      dateStyle: "short",
                      timeStyle: "short",
                    }).format(new Date(row.createdAt))}{" "}
                  </p>
                  {!recent && <small>Record {row.targetId}</small>}
                </div>
                <span className="w-fit rounded-md bg-success-soft px-2 py-1 text-xs font-medium text-success">
                  Success
                </span>
              </li>
            ))}
          </ul>
          {!data.data.items.length && <p>No activity matches these filters.</p>}
          {!recent && (after || data.data.next) && (
            <>
              <Button
                className="mt-4 mr-2"
                disabled={!after}
                onClick={() => setAfter("")}
              >
                First page
              </Button>
              <Button
                disabled={!data.data.next}
                onClick={() => setAfter(data.data?.next ?? "")}
              >
                Next activity page
              </Button>
            </>
          )}
        </>
      )}
    </Card>
  );
}
