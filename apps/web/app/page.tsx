import { ArrowRight, Users, ShieldCheck, ClipboardList } from "lucide-react";
import { healthResponse } from "@proctara/contracts";
import Link from "next/link";
import { Shell } from "@/components/shell";
import { AssessmentArt } from "@/components/assessment-art";
import { buttonStyles } from "@/components/ui/button";
export const dynamic = "force-dynamic";
async function isReady() {
  try {
    const res = await fetch(new URL("/api/v1/ready", process.env.API_ORIGIN), {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    return (
      res.ok && healthResponse.parse(await res.json()).data.status === "ready"
    );
  } catch {
    return false;
  }
}
export default async function Home() {
  const ready = await isReady();
  return (
    <Shell
      context="public"
      links={
        <Link
          className="text-sm font-semibold hover:text-primary"
          href="/login"
        >
          Sign in
        </Link>
      }
    >
      <section className="grid items-center gap-6 py-12 sm:py-16 lg:grid-cols-[1.05fr_1fr] lg:gap-12 lg:py-20">
        <div>
          <div className="mb-6 flex items-center gap-3 text-xs font-semibold tracking-[.14em] text-primary uppercase">
            <span className="h-0.5 w-7 bg-primary" />
            Training organizations
          </div>
          <h1 className="max-w-xl text-[clamp(2.6rem,5vw,4.4rem)] leading-[1.07] font-semibold tracking-[-.06em]">
            A shared home for <span className="text-primary">assessments.</span>
          </h1>
          <p className="mt-6 max-w-lg text-base leading-7 text-muted-foreground sm:text-lg">
            Bring instructors and learners into one workspace. Organize cohorts,
            prepare assessments and control who can access each draft.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              className={buttonStyles() + " min-h-12 px-5"}
              href="/register"
            >
              Create an organization <ArrowRight size={17} aria-hidden />
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-11 items-center px-2 font-semibold text-primary hover:underline"
            >
              Sign in
            </Link>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Free plan available. No payment details required.
          </p>
        </div>
        <AssessmentArt />
      </section>
      <section
        aria-label="Workspace features"
        className="grid gap-8 border-y border-border py-9 md:grid-cols-3 md:gap-12"
      >
        {[
          {
            Icon: Users,
            title: "Member management",
            copy: "Invite people by email and assign the right role in each organization.",
          },
          {
            Icon: ClipboardList,
            title: "Assessment drafts",
            copy: "Set timing, instructions and pass marks, then come back to your saved work.",
          },
          {
            Icon: ShieldCheck,
            title: "Access controls",
            copy: "Require two-factor authentication for admins and review activity in the audit log.",
          },
        ].map(({ Icon, title, copy }) => (
          <div key={title} className="flex gap-4">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-card text-primary">
              <Icon size={20} aria-hidden />
            </span>
            <div>
              <h2 className="font-semibold tracking-tight">{title}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{copy}</p>
            </div>
          </div>
        ))}
      </section>
      <footer className="flex flex-wrap items-center justify-between gap-3 py-6 text-xs text-muted-foreground">
        <span>© Proctara</span>
        {process.env.NODE_ENV === "development" && (
          <Link href="/preview/admin">Explore development shells</Link>
        )}
        <div className="flex items-center gap-2">
          Assessment service
          <span
            className={
              ready
                ? "size-2 rounded-full bg-success"
                : "size-2 rounded-full bg-destructive"
            }
          />
          <span>{ready ? "Available" : "Unavailable"}</span>
        </div>
      </footer>
    </Shell>
  );
}
