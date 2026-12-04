import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Shell } from "@/components/shell";
import { protectedRead } from "@/lib/current-user";
export default async function Platform() {
  const data = await protectedRead("platform", z.object({ name: z.string() }));
  if (!data) notFound();
  return (
    <Shell
      context="platform"
      links={
        <nav aria-label="Platform navigation">
          <Link href="/account">Account</Link>
        </nav>
      }
    >
      <h1>{data.name}</h1>
      <p>Your operator session is verified.</p>
    </Shell>
  );
}
