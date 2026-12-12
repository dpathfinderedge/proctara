"use client";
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
import { Drafts } from "../assessments/drafts";
export type OrganizationView =
  "assessments" | "learners" | "cohorts" | "settings" | "audit" | "dashboard";
export type OrganizationProps = {
  userId: string;
  organizationId: string;
  organizationName: string;
  admin: boolean;
};
export function OrganizationPanel(
  props: OrganizationProps & { view: OrganizationView },
) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: 0 } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <div className="identity-stack organization-panel">
        <div className="intro">
          <p className="eyebrow">{props.organizationName}</p>
          <h1>
            {
              {
                cohorts: "Cohorts",
                learners: "Learners",
                assessments: "My assessments",
                settings: "Organization settings",
                audit: "Audit log",
                dashboard: "Organization overview",
              }[props.view]
            }
          </h1>
        </div>
        {props.view === "cohorts" && <Cohorts {...props} />}
        {props.view === "assessments" && <Drafts {...props} />}
        {props.view === "learners" && (
          <Card>
            <Roster {...props} editable={false} />
          </Card>
        )}
        {props.view === "settings" && <Settings {...props} />}
        {props.view === "audit" && <Audit {...props} />}
        {props.view === "dashboard" && <Dashboard {...props} />}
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
  return (
    <>
      <Card>
        <h2>Current organization activity</h2>
        {data.isPending && <p role="status">Loading overview…</p>}
        {data.error && <p role="alert">{data.error.message}</p>}
        {data.data && (
          <dl>
            <dt>Active members</dt>
            <dd>{data.data.activeMembers}</dd>
            <dt>Pending invitations</dt>
            <dd>{data.data.pendingInvitations}</dd>
            <dt>Active cohorts</dt>
            <dd>
              {data.data.activeCohorts}
              {data.data.cohortLimit !== null && ` / ${data.data.cohortLimit}`}
            </dd>
            <dt>Storage in use or reserved</dt>
            <dd>
              {(data.data.storageUsedBytes / 1048576).toFixed(2)} MB
              {data.data.storageLimitBytes !== null &&
                ` / ${(data.data.storageLimitBytes / 1048576).toFixed(2)} MB`}
            </dd>
          </dl>
        )}
      </Card>
      <Audit {...props} />
    </>
  );
}
function Audit(props: OrganizationProps) {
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
      <h2>Organization activity log</h2>
      <p>
        Successful recorded actions, including the actor and affected record.
        Filters use UTC timestamps. Display timezone: {timezone}.
      </p>
      <ActionForm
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
      {data.isPending && <p role="status">Loading activity…</p>}
      {data.error && <p role="alert">{data.error.message}</p>}
      {data.data && (
        <>
          <ul className="identity-list">
            {data.data.items.map((row) => (
              <li key={row.id}>
                <strong>{row.action}</strong>
                <p>
                  {row.actor} ·{" "}
                  {new Intl.DateTimeFormat(locale, {
                    timeZone: timezone,
                    dateStyle: "short",
                    timeStyle: "short",
                  }).format(new Date(row.createdAt))}{" "}
                  · {row.outcome}
                </p>
                <small>Record {row.targetId}</small>
              </li>
            ))}
          </ul>
          {!data.data.items.length && <p>No activity matches these filters.</p>}
          <button disabled={!after} onClick={() => setAfter("")}>
            First page
          </button>
          <button
            disabled={!data.data.next}
            onClick={() => setAfter(data.data?.next ?? "")}
          >
            Next activity page
          </button>
        </>
      )}
    </Card>
  );
}
