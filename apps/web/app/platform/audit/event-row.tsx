import {
  auditActivities,
  auditArea,
  type platformAuditEntry,
  type platformAuditQuery,
} from "@proctara/contracts";
import type { z } from "zod";
import {
  Banknote,
  ChevronDown,
  Eye,
  LifeBuoy,
  ShieldCheck,
} from "lucide-react";
import { names } from "@/components/billing/plans";
import { query } from "../billing-list";
import { directoryPath } from "../organizations/directory";

export type Filters = z.infer<typeof platformAuditQuery>;
type Entry = z.infer<typeof platformAuditEntry>;
type Area = z.infer<typeof auditArea>;
type Action = Entry["action"];
export const path = "/platform/audit";
export const areas = {
  security: "Security",
  settings: "Settings",
  billing: "Billing",
  support: "Support",
  access: "Read access",
};
export const actions: Record<Action, string> = {
  "platform.bootstrap": "First operator granted access",
  "platform.organization.suspended": "Organization suspended",
  "platform.organization.emergencySuspended": "Emergency suspension applied",
  "platform.organization.reactivated": "Organization reactivated",
  "platform.plan.revised": "Plan revised",
  "enterprise.reviewed": "Enterprise terms reviewed",
  "enterprise.provisioned": "Enterprise activated",
  "enterprise.limitsAssigned": "Enterprise limits assigned",
  "enterprise.ended": "Enterprise ended",
  "platform.support.viewed": "Support status viewed",
  "platform.support.attempt.matched": "Exam attempt found",
  "platform.support.attempt.missing": "No matching exam attempt",
  "platform.support.export.matched": "Report export found",
  "platform.support.export.missing": "No matching report export",
  "platform.support.receipt.matched": "Payment receipt found",
  "platform.support.receipt.missing": "No matching payment receipt",
  "platform.overview": "Overview viewed",
  "platform.organizations.listed": "Organization list viewed",
  "platform.organization.viewed": "Organization profile viewed",
  "platform.subscriptions.listed": "Subscriptions viewed",
  "platform.subscription.viewed": "Subscription history viewed",
  "platform.payments.listed": "Payment list viewed",
  "platform.plans.viewed": "Plan details viewed",
  "platform.usage.viewed": "Usage report viewed",
  "platform.audit.viewed": "Audit logs viewed",
  "platform.settings.viewed": "Platform settings viewed",
  "platform.settings.updated": "Workspace defaults changed",
};
const icons = {
  security: ShieldCheck,
  settings: ShieldCheck,
  billing: Banknote,
  support: LifeBuoy,
  access: Eye,
};
const sources = {
  settled: "Settled payments",
  checkouts: "Test checkouts",
  invoices: "Test invoices",
};
const groups = new Map<Action, Area>();
for (const key of auditArea.options)
  for (const action of auditActivities[key]) groups.set(action, key);

const stamp = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});

function target(entry: Entry) {
  if (entry.organization) return entry.organization.name;
  if (entry.tier) return names[entry.tier] + " plan";
  if (entry.source) return sources[entry.source];
  if (entry.targetOperator)
    return "Operator " + entry.targetOperator.slice(0, 8);
  if (entry.action.startsWith("platform.settings."))
    return "Defaults revision " + entry.revision;
  if (entry.revision) return "Plan revision " + entry.revision;
  return "Platform";
}

function References({ entry, filters }: { entry: Entry; filters: Filters }) {
  const { actorId, organization, revision, targetOperator } = entry;
  return (
    <div className="border-t border-border bg-background/70 px-4 py-4 sm:px-6">
      <dl className="grid min-w-0 gap-4 text-xs sm:grid-cols-2 [&_dt]:mb-1 [&_dt]:font-medium [&_dt]:text-muted-foreground [&_dd]:font-mono [&_dd]:wrap-anywhere">
        <div>
          <dt>Event ID</dt>
          <dd>{entry.id}</dd>
        </div>
        <div>
          <dt>Action</dt>
          <dd>{entry.action}</dd>
        </div>
        {actorId && (
          <div>
            <dt>Operator ID</dt>
            <dd>{actorId}</dd>
          </div>
        )}
        {targetOperator && (
          <div>
            <dt>Granted to operator</dt>
            <dd>{targetOperator}</dd>
          </div>
        )}
        {organization && (
          <div>
            <dt>Organization ID</dt>
            <dd>{organization.id}</dd>
          </div>
        )}
        {revision && (
          <div>
            <dt>
              {organization
                ? "Subscription"
                : entry.action.startsWith("platform.settings.")
                  ? "Defaults"
                  : "Plan"}{" "}
              revision
            </dt>
            <dd>{revision}</dd>
          </div>
        )}
      </dl>
      {(organization || actorId) && (
        <div className="mt-3 flex flex-wrap gap-x-6 text-sm font-medium text-primary [&_a]:inline-flex [&_a]:min-h-10 [&_a]:items-center [&_a:hover]:underline">
          {organization && (
            <a href={directoryPath + "/" + organization.id}>
              Open organization
            </a>
          )}
          {actorId && filters.operator !== actorId && (
            <a
              href={
                path +
                query({ ...filters, operator: actorId, before: undefined })
              }
            >
              Filter by this operator
            </a>
          )}
          {actorId && filters.operator === actorId && (
            <a
              href={
                path +
                query({ ...filters, operator: undefined, before: undefined })
              }
            >
              Show all operators
            </a>
          )}
        </div>
      )}
    </div>
  );
}

export function EventRow({
  entry,
  filters,
}: {
  entry: Entry;
  filters: Filters;
}) {
  const area = groups.get(entry.action);
  if (!area) throw Error("Unknown audit activity");
  const Icon = icons[area];
  return (
    <li>
      <details className="group">
        <summary className="grid min-w-0 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-4 hover:bg-background group-open:bg-background/70 sm:px-6 lg:grid-cols-[auto_1fr_10rem_13rem_auto] [&::-webkit-details-marker]:hidden">
          <span className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
            <Icon aria-hidden size={18} />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold wrap-anywhere">
              {actions[entry.action]}
            </span>
            <span className="mt-1 block text-xs wrap-anywhere text-muted-foreground">
              {areas[area]} · {target(entry)}
            </span>
          </span>
          <span className="col-start-2 text-xs text-muted-foreground lg:col-start-auto">
            {entry.actorId ? (
              <span>
                Operator{" "}
                <span className="font-mono text-foreground">
                  {entry.actorId.slice(0, 8)}
                </span>
              </span>
            ) : entry.action === "platform.bootstrap" ? (
              "Bootstrap command"
            ) : (
              "System"
            )}
          </span>
          <time
            className="col-start-2 text-xs text-muted-foreground tabular-nums lg:col-start-auto lg:text-right"
            dateTime={entry.createdAt}
          >
            {stamp.format(new Date(entry.createdAt))} UTC
          </time>
          <ChevronDown
            aria-hidden
            size={16}
            className="col-start-3 row-start-1 text-muted-foreground group-open:rotate-180 lg:col-start-auto lg:row-start-auto"
          />
        </summary>
        <References entry={entry} filters={filters} />
      </details>
    </li>
  );
}
