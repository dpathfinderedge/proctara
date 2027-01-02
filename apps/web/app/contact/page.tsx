import { Navigation, Footer } from "@/components/marketing/navigation";
import { Contact } from "@/components/marketing/contact";
import { loadSite } from "@/components/marketing/pricing";

export const metadata = { title: "Contact Proctara" };
export default async function ContactPage() {
  const data = await loadSite();
  return (
    <>
      <Navigation />
      <main id="content" className="mx-auto max-w-6xl px-4 sm:px-8">
        <section className="grid scroll-mt-6 items-start gap-8 py-9 sm:py-16 lg:grid-cols-[.85fr_1.15fr] lg:gap-20">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
              Talk to Proctara
            </h1>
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
      </main>
      <Footer />
    </>
  );
}
