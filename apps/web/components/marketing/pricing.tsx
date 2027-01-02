import { formatBillingAmount, publicSite } from "@proctara/contracts";
import { features, names } from "@/components/billing/plans";
import { Contact, ReloadPlans } from "./contact";
import { buttonStyles } from "@/components/ui/button";
import { Check, Minus } from "lucide-react";

async function loadSite() {
  try {
    const response = await fetch(
      new URL("/api/v1/identity/public/site", process.env.API_ORIGIN),
      { cache: "no-store", signal: AbortSignal.timeout(5000) },
    );
    if (response.ok) return publicSite.parse((await response.json()).data);
  } catch {
    return null;
  }
  return null;
}
export async function Pricing() {
  const data = await loadSite();
  const plans = data?.catalog ?? [];
  return (
    <>
      <section
        id="pricing"
        className="scroll-mt-6 border-t border-border py-16 sm:py-24"
      >
        <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Start free. Compare plans.
        </h2>
        <p className="mt-3 max-w-2xl text-base text-muted-foreground">
          Free has no expiry date and requires no card. A Professional trial is
          optional for eligible workspaces.
        </p>
        {plans.some((p) => p.proposed) && (
          <p className="mt-5 rounded-lg bg-accent p-3 text-sm text-primary">
            Preview plans are proposals. Their features can change and they are
            unavailable for purchase.
          </p>
        )}
        {plans.length > 2 && (
          <p className="mt-4 text-sm text-muted-foreground md:hidden">
            Scroll the table sideways to compare all plans.
          </p>
        )}
        {plans.length ? (
          <div
            role="region"
            aria-label="Compare plans"
            tabIndex={0}
            className="mt-7 w-full overflow-x-auto rounded-2xl border border-border bg-card [contain:inline-size]"
          >
            <table className="w-full text-left text-sm [&_td]:min-w-36 [&_td]:p-4 [&_td]:text-center [&_th]:p-4 [&_tr]:border-b [&_tr]:border-border">
              <caption className="sr-only">
                Plan pricing, features and workspace limits
              </caption>
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 bg-card">
                    Plan
                  </th>
                  {plans.map((p) => (
                    <th
                      key={p.tier}
                      scope="col"
                      className="text-center text-base"
                    >
                      {names[p.tier]}
                      {p.proposed && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          Preview
                        </span>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row" className="sticky left-0 bg-card font-medium">
                    Pricing
                  </th>
                  {plans.map((p) => (
                    <td key={p.tier}>
                      {p.tier === "free" ? (
                        "Always free"
                      ) : p.proposed ? (
                        "Pending approval"
                      ) : p.tier === "enterprise" ? (
                        <a
                          href="#contact"
                          className="font-medium text-primary underline"
                        >
                          Contact team
                        </a>
                      ) : p.prices.length ? (
                        p.prices.map((price) => (
                          <div key={price.cadence}>
                            {formatBillingAmount(price)} {price.cadence}
                          </div>
                        ))
                      ) : (
                        "Not published"
                      )}
                    </td>
                  ))}
                </tr>
                {features.map(([label, has]) => (
                  <tr key={label}>
                    <th
                      scope="row"
                      className="sticky left-0 bg-card font-medium"
                    >
                      {label}
                    </th>
                    {plans.map((p) => (
                      <td key={p.tier}>
                        {has(p) ? (
                          <Check
                            aria-hidden
                            className="mx-auto text-primary"
                            size={18}
                          />
                        ) : (
                          <Minus
                            aria-hidden
                            size={16}
                            className="mx-auto text-muted-foreground"
                          />
                        )}
                        <span className="sr-only">
                          {has(p) ? "Included" : "Not included"}
                        </span>
                      </td>
                    ))}
                  </tr>
                ))}
                {(
                  [
                    "members",
                    "assessments",
                    "concurrentAttempts",
                    "questions",
                    "cohorts",
                    "storage",
                  ] as const
                ).map((key, i) => (
                  <tr key={key}>
                    <th
                      scope="row"
                      className="sticky left-0 bg-card font-medium"
                    >
                      {
                        [
                          "Members",
                          "Assessments",
                          "Concurrent attempts",
                          "Bank questions",
                          "Cohort limit",
                          "Storage",
                        ][i]
                      }
                    </th>
                    {plans.map((p) => {
                      if (
                        key === "cohorts" &&
                        !p.capabilities.includes("cohortManagement")
                      )
                        return <td key={p.tier}>Not included</td>;
                      const value = p.limits?.[key];
                      return (
                        <td key={p.tier}>
                          {value === undefined
                            ? "Pending"
                            : value === null
                              ? "No plan cap"
                              : typeof value === "string"
                                ? BigInt(value).toLocaleString("en") + " bytes"
                                : value.toLocaleString("en")}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p role="status" className="mt-6">
            Plan details are temporarily unavailable. <ReloadPlans />
          </p>
        )}
        <a href="/register" className={buttonStyles() + " mt-6"}>
          Create a Free workspace
        </a>
      </section>
      <section
        id="contact"
        className="grid scroll-mt-6 items-start gap-8 border-t border-border py-16 lg:grid-cols-[.85fr_1.15fr] lg:gap-20"
      >
        <div>
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Talk to us
          </h2>
          <p className="mt-4 max-w-md text-base text-muted-foreground">
            Request a walkthrough, compare plans or discuss a rollout for a
            larger training program.
          </p>
        </div>
        {!data || data.contact === "unavailable" ? (
          <p className="rounded-xl border border-border p-5">
            Inquiries are temporarily unavailable. You can still{" "}
            <a href="/register" className="underline">
              start free
            </a>
            .
          </p>
        ) : (
          <Contact preview={data.contact === "preview"} />
        )}
      </section>
    </>
  );
}
