import { directoryQuery, platformDirectory } from "@proctara/contracts";
import { notFound } from "next/navigation";
import { ArrowRight, Building2, ShieldCheck } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { names } from "@/components/billing/plans";
import { protectedRead } from "@/lib/current-user";
import { AccessBadge, type Search } from "../organizations/directory";
import { Lookup, query, Results } from "../billing-list";

const path = "/platform/support";
const searchQuery = directoryQuery.pick({ q: true, page: true });
export default async function Support({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const parsed = searchQuery.safeParse(await searchParams);
  if (!parsed.success) notFound();
  const filters = parsed.data;
  const data = await protectedRead(
    "platform/organizations" + query(filters),
    platformDirectory,
  );
  if (!data) notFound();
  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Support
          </h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Choose the reporting organization to check processing delays or
            trace a record.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 rounded-lg bg-accent px-3 py-2 text-xs font-medium text-primary">
          <ShieldCheck size={16} aria-hidden />
          Read-only · Access logged
        </span>
      </header>
      <Card className="p-0 sm:p-0">
        <form
          action={path}
          role="search"
          className="grid items-end gap-3 border-b border-border p-4 sm:p-5 lg:grid-cols-[1fr_auto] [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-sm [&_label]:font-medium"
        >
          <Lookup
            label="Organization"
            value={filters.q}
            placeholder="Name or organization ID"
          />
          <Button type="submit" variant="primary" className="min-h-11">
            Find organization
          </Button>
          <p className="col-span-full text-xs text-muted-foreground">
            Use organization details only. You can check a specific record after
            selecting a workspace.
          </p>
        </form>
        <Results
          path={path}
          filters={filters}
          total={data.total}
          count={data.items.length}
          empty="No organizations yet"
        >
          <ul
            aria-label="Support organizations"
            className="divide-y divide-border"
          >
            {data.items.map((org) => (
              <li key={org.id}>
                <a
                  className="group grid gap-3 p-4 hover:bg-background sm:grid-cols-[1fr_auto_auto] sm:items-center sm:gap-5 sm:px-5"
                  href={path + "/" + org.id + query(filters)}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="rounded-lg bg-background p-2 text-muted-foreground group-hover:bg-accent group-hover:text-primary max-sm:hidden">
                      <Building2 aria-hidden size={18} />
                    </span>
                    <span className="grid min-w-0 gap-1">
                      <span className="text-sm font-semibold wrap-anywhere group-hover:text-primary">
                        {org.name}
                      </span>
                      <span className="font-mono text-xs wrap-anywhere text-muted-foreground">
                        {org.id}
                      </span>
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                    {names[org.tier]}
                    <AccessBadge access={org.access} />
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium text-primary">
                    Investigate <ArrowRight size={16} aria-hidden />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </Results>
      </Card>
    </>
  );
}
