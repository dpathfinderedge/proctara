import { Footer, Navigation } from "./navigation";

export function Information({
  title,
  sections,
}: {
  title: string;
  sections: [string, string][];
}) {
  return (
    <>
      <Navigation />
      <main id="content" className="mx-auto max-w-3xl px-5 py-14 sm:py-20">
        <h1 className="text-4xl font-semibold tracking-tight">{title}</h1>
        <p className="my-8 rounded-xl border border-border bg-card p-5 font-medium">
          Development preview. This overview describes current product behavior.
          The formal document is pending review and approval.
        </p>
        {sections.map(([heading, body]) => (
          <section key={heading} className="mb-8">
            <h2 className="text-xl font-semibold tracking-tight">{heading}</h2>
            <p className="mt-2 text-base leading-7 text-muted-foreground">
              {body}
            </p>
          </section>
        ))}
        <a className="font-semibold text-primary underline" href="/">
          Back to Proctara
        </a>
      </main>
      <Footer />
    </>
  );
}
