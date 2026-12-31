import {
  formatBillingAmount,
  paymentListQuery,
  paymentSource,
  paymentStates,
  platformPaymentList,
  type platformPayment,
} from "@proctara/contracts";
import { notFound } from "next/navigation";
import type { z } from "zod";
import { ChevronDown, FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control } from "@/components/ui/styles";
import { names } from "@/components/billing/plans";
import { protectedRead } from "@/lib/current-user";
import type { Search } from "../organizations/directory";
import {
  ListHeader,
  Lookup,
  query,
  Results,
  time,
  Workspace,
} from "../billing-list";

type Source = z.infer<typeof paymentSource>;
type Payment = z.infer<typeof platformPayment>;
type Filters = z.infer<typeof paymentListQuery>;
const path = "/platform/payments";
const sources: Record<Source, string> = {
  settled: "Settled payments",
  checkouts: "Test checkouts",
  invoices: "Test invoices",
};
const states: Record<Payment["state"], string> = {
  settled: "Settled",
  queued: "Queued",
  initializing: "Initializing",
  pending: "Pending",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  failed: "Failed",
  reversed: "Reversed",
  review: "Needs review",
  attention: "Needs attention",
  unverified: "Unverified",
  paid: "Paid",
};

function SourceLinks({
  source,
  filters,
}: {
  source: Source;
  filters: Filters;
}) {
  return (
    <nav
      aria-label="Payment records"
      className="flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1 sm:w-fit"
    >
      {paymentSource.options.map((key) => (
        <a
          key={key}
          href={path + query({ source: key, q: filters.q })}
          aria-current={source === key ? "page" : undefined}
          className="inline-flex min-h-10 grow items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:text-primary aria-[current]:bg-accent aria-[current]:text-primary"
        >
          {key !== "settled" && <FlaskConical size={14} aria-hidden />}
          {sources[key]}
        </a>
      ))}
    </nav>
  );
}

function SearchPayments({
  source,
  filters,
}: {
  source: Source;
  filters: Filters;
}) {
  return (
    <form
      action={path}
      role="search"
      className={
        "grid items-end gap-3 border-b border-border p-4 sm:p-5 [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-xs [&_label]:font-medium " +
        (source === "settled"
          ? "lg:grid-cols-[1fr_auto]"
          : "grid-cols-2 lg:grid-cols-[2fr_1fr_auto]")
      }
    >
      <input type="hidden" name="source" value={source} />
      <Lookup
        label="Organization or reference"
        value={filters.q}
        placeholder={
          source === "settled"
            ? "Name, organization ID, transaction or receipt ID"
            : "Name, ID or test reference"
        }
      />
      {source !== "settled" && (
        <label>
          Status
          <select name="state" defaultValue={filters.state} className={control}>
            <option value="all">All statuses</option>
            {paymentStates[source].options.map((state) => (
              <option key={state} value={state}>
                {states[state]}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button variant="primary" className="min-h-11" type="submit">
        Search
      </Button>
    </form>
  );
}

function Badge({ state }: { state: Payment["state"] }) {
  const color = ["paid", "confirmed", "settled"].includes(state)
    ? "bg-success-soft text-success"
    : ["review", "reversed", "unverified", "failed", "attention"].includes(
          state,
        )
      ? "bg-destructive-soft text-destructive"
      : "bg-background text-muted-foreground ring-1 ring-inset ring-border";
  return (
    <span
      className={
        "inline-flex rounded-full px-2.5 py-1 text-xs font-medium " + color
      }
    >
      {states[state]}
    </span>
  );
}
function reference(item: Payment) {
  return item.kind === "settled"
    ? item.receiptId
    : item.kind === "invoices"
      ? item.id
      : item.reference;
}

function RecordDetails({ item }: { item: Payment }) {
  return (
    <dl className="mt-2 grid gap-4 rounded-xl bg-background p-4 text-sm sm:grid-cols-2 lg:grid-cols-3 [&_dt]:mb-1 [&_dt]:text-xs [&_dt]:font-medium [&_dt]:text-muted-foreground [&_dd]:wrap-anywhere">
      <div>
        <dt>Organization ID</dt>
        <dd className="font-mono text-xs">{item.workspace.id}</dd>
      </div>
      <div>
        <dt>Transaction ID</dt>
        <dd className="font-mono text-xs">
          {item.transaction ?? "No transaction linked"}
        </dd>
      </div>
      <div>
        <dt>
          {item.kind === "settled"
            ? "Receipt ID"
            : item.kind === "checkouts"
              ? "Checkout reference"
              : "Invoice ID"}
        </dt>
        <dd className="font-mono text-xs">{reference(item)}</dd>
      </div>
      {item.kind !== "checkouts" && (
        <>
          <div>
            <dt>Period start</dt>
            <dd>{time(item.periodStart)}</dd>
          </div>
          <div>
            <dt>Period end</dt>
            <dd>{time(item.periodEnd)}</dd>
          </div>
          <div>
            <dt>Paid at</dt>
            <dd>{item.paidAt ? time(item.paidAt) : "No recorded payment"}</dd>
          </div>
        </>
      )}
      {item.kind === "invoices" && (
        <div>
          <dt>Checkout reference</dt>
          <dd className="font-mono text-xs">{item.reference}</dd>
        </div>
      )}
      {item.kind !== "settled" && (
        <>
          <div>
            <dt>
              {item.kind === "invoices" ? "Last checked" : "Last updated"}
            </dt>
            <dd>
              {time(item.kind === "invoices" ? item.checkedAt : item.updatedAt)}
            </dd>
          </div>
          <div>
            <dt>
              {item.kind === "invoices"
                ? "Next renewal check"
                : "Next checkout check"}
            </dt>
            <dd>{item.nextCheck ? time(item.nextCheck) : "None scheduled"}</dd>
          </div>
        </>
      )}
      {item.kind === "checkouts" && item.renewal && (
        <div>
          <dt>Renewal status</dt>
          <dd className="capitalize">
            {item.renewal === "nonRenewing" ? "Non-renewing" : item.renewal}
          </dd>
        </div>
      )}
    </dl>
  );
}

const columns = "md:grid-cols-[1.35fr_1fr_1fr_1fr] md:items-start";
function PaymentRow({ item }: { item: Payment }) {
  const amount =
    item.kind === "settled"
      ? item.price
      : {
          minorDigits: 2,
          currency: item.currency,
          amountMinor: String(item.amountMinor),
        };
  const date =
    item.kind === "settled"
      ? item.paidAt
      : item.kind === "checkouts"
        ? item.createdAt
        : item.periodStart;
  const cadence = item.kind === "settled" ? item.price.cadence : item.cadence;
  return (
    <li className="min-w-0 px-4 py-4 text-sm sm:px-5">
      <div className={"grid grid-cols-2 gap-4 " + columns}>
        <div className="col-span-full min-w-0 md:col-span-1">
          <Workspace id={item.workspace.id} name={item.workspace.name} />
        </div>
        <div className="min-w-0">
          <p className="font-semibold wrap-anywhere tabular-nums">
            {formatBillingAmount(amount)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {names[item.tier]} · {cadence}
          </p>
        </div>
        <div className="justify-self-end md:justify-self-start">
          <Badge state={item.state} />
        </div>
        <div className="col-span-full text-xs leading-5 text-muted-foreground md:col-span-1 md:text-right">
          <span className="md:sr-only">{dateLabel(item.kind)} · </span>
          {time(date)}
        </div>
      </div>
      <details className="group mt-1.5">
        <summary className="inline-flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-md text-xs font-medium text-primary hover:underline">
          <ChevronDown
            size={14}
            aria-hidden
            className="shrink-0 group-open:rotate-180"
          />
          Payment details<span className="sr-only"> for {reference(item)}</span>
        </summary>
        <RecordDetails item={item} />
      </details>
    </li>
  );
}
function dateLabel(source: Source) {
  return source === "settled"
    ? "Paid at"
    : source === "checkouts"
      ? "Created"
      : "Period start";
}
export default async function Payments({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const parsed = paymentListQuery.safeParse(await searchParams);
  if (!parsed.success) notFound();
  const filters = parsed.data;
  const source = filters.source ?? "settled";
  const data = await protectedRead(
    "platform/payments" + query(filters),
    platformPaymentList,
  );
  if (!data) notFound();
  return (
    <>
      <ListHeader
        title="Payments"
        description="Look up transaction references, amounts and coverage periods."
        asOf={data.asOf}
      />
      {data.sandboxAvailable && (
        <SourceLinks filters={filters} source={source} />
      )}
      {source !== "settled" && (
        <p className="rounded-xl bg-accent px-4 py-3 text-sm text-primary">
          Paystack sandbox · Simulated activity only. These records do not
          change workspace access.
        </p>
      )}
      <Card className="p-0 sm:p-0">
        <SearchPayments source={source} filters={filters} />
        <Results
          path={path}
          filters={filters}
          total={data.total}
          count={data.items.length}
          empty={"No " + sources[source].toLowerCase() + " yet"}
        >
          <div
            aria-hidden
            className={
              "hidden gap-4 border-b border-border bg-background px-5 py-3 text-xs font-medium text-muted-foreground md:grid " +
              columns
            }
          >
            <span>Organization</span>
            <span>{source === "settled" ? "Amount" : "Test amount"}</span>
            <span>Status</span>
            <span className="text-right">{dateLabel(source)}</span>
          </div>
          <ul aria-label={sources[source]} className="divide-y divide-border">
            {data.items.map((item) => (
              <PaymentRow key={reference(item)} item={item} />
            ))}
          </ul>
        </Results>
      </Card>
      <p className="text-xs leading-5 text-muted-foreground">
        Showing stored records, newest first. Opening payment details does not
        contact the provider or retry a charge.
      </p>
    </>
  );
}
