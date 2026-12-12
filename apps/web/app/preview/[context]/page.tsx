import Link from "next/link";
import { notFound } from "next/navigation";
import { contexts, Shell } from "@/components/shell";
import { Card } from "@/components/ui/card";
export default async function Preview({
  params,
}: {
  params: Promise<{ context: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const value = (await params).context;
  const context = contexts.find((item) => item === value);
  if (!context) notFound();
  return (
    <Shell context={context}>
      <h1>Shell preview</h1>
      <p>Development layout for the {context} context.</p>
      <Card>
        <h2>Preview a layout</h2>
        <div className="mt-6 flex flex-wrap gap-4">
          {contexts.map((item) => (
            <Link
              key={item}
              aria-current={item === context ? "page" : undefined}
              href={"/preview/" + item}
            >
              {item}
            </Link>
          ))}
        </div>
      </Card>
    </Shell>
  );
}
