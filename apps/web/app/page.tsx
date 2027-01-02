import {
  ArrowRight,
  ShieldCheck,
  Check,
  PenLine,
  Users,
  ChartNoAxesCombined,
} from "lucide-react";
import { healthResponse } from "@proctara/contracts";
import { Navigation, Footer } from "@/components/marketing/navigation";
import { Sample } from "@/components/marketing/sample";
import { Pricing } from "@/components/marketing/pricing";
import { buttonStyles } from "@/components/ui/button";
import { Suspense } from "react";
export const metadata = {
  title: "Proctara | Online assessments for training organizations",
  description:
    "Build exams, monitor sessions and release results for your training cohorts. Start a permanent Free workspace without a card.",
};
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

async function Status() {
  const ready = await isReady();
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground">
      Assessment service{" "}
      <span
        aria-hidden
        className={
          "size-2 rounded-full " + (ready ? "bg-success" : "bg-destructive")
        }
      />
      <span>{ready ? "Available" : "Unavailable"}</span>
    </p>
  );
}
const steps = [
  {
    Icon: PenLine,
    title: "Build an assessment",
    text: "Reuse questions from your private bank. Mix multiple-choice questions with written answers and file uploads, then publish a fixed version.",
  },
  {
    Icon: Users,
    title: "Assign a cohort",
    text: "Choose learners, set a deadline and decide how many attempts to allow. Learners see their instructions before they begin.",
  },
  {
    Icon: ChartNoAxesCombined,
    title: "Review and release",
    text: "Grade written work alongside automatically scored answers. Review flagged sessions and decide when learners can see results.",
  },
];
export default function Home() {
  return (
    <>
      <Navigation />
      <main id="content">
        <div className="bg-card">
          <section className="mx-auto grid max-w-7xl items-center gap-10 px-4 py-12 sm:px-8 sm:py-16 lg:grid-cols-[1fr_1.05fr] lg:gap-12 xl:gap-20 xl:py-20">
            <div className="min-w-0">
              <p className="mb-6 flex items-center gap-3 text-xs font-semibold tracking-[.14em] text-primary uppercase">
                <span className="h-0.5 w-7 bg-primary" />
                For training organizations
              </p>
              <h1 className="max-w-xl text-[clamp(2.45rem,5vw,4rem)] leading-[1.09] font-semibold tracking-[-.055em]">
                See what your{" "}
                <span className="text-primary">learners know.</span>
              </h1>
              <p className="mt-6 max-w-lg text-lg leading-8 text-muted-foreground">
                Create online exams, monitor sessions and release results to
                each cohort. Keep your instructors and learners in one
                workspace.
              </p>
              <div className="mt-8 flex flex-wrap items-center gap-4">
                <a
                  href="/register"
                  className={buttonStyles() + " min-h-12 px-5"}
                >
                  Get started free <ArrowRight aria-hidden size={17} />
                </a>
                <a
                  href="#contact"
                  className={buttonStyles("secondary") + " min-h-12 px-5"}
                >
                  Request a demo
                </a>
              </div>
              <p className="mt-4 inline-flex items-center gap-2 text-sm text-muted-foreground">
                <Check aria-hidden className="text-success" size={17} />
                No credit card. Free never expires.
              </p>
            </div>
            <Sample />
          </section>
        </div>
        <section
          id="workflow"
          className="mx-auto max-w-7xl scroll-mt-6 px-4 py-16 sm:px-8 sm:py-20"
        >
          <p className="text-xs font-semibold tracking-[.14em] text-primary uppercase">
            How it works
          </p>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
            From first question to final result
          </h2>
          <ol
            id="features"
            className="mt-10 grid scroll-mt-6 gap-8 md:grid-cols-3 md:gap-0"
          >
            {steps.map(({ Icon, title, text }, i) => (
              <li key={title} className="min-w-0">
                <div className="flex items-center gap-3 text-primary">
                  <Icon size={22} aria-hidden />
                  <span className="font-mono text-xs">0{i + 1}</span>
                  <span className="h-px grow bg-border md:mr-5" />
                </div>
                <div className="mt-5 md:pr-8">
                  <h3 className="text-xl font-semibold tracking-tight">
                    {title}
                  </h3>
                  <p className="mt-2 text-base leading-7 text-muted-foreground">
                    {text}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <div className="mx-auto max-w-7xl px-4 sm:px-8">
          <section
            id="security"
            className="mb-16 grid scroll-mt-6 gap-8 rounded-3xl bg-[#1b1c43] p-6 text-white sm:p-12 lg:grid-cols-[.9fr_1fr] lg:gap-16"
          >
            <div>
              <ShieldCheck size={38} aria-hidden className="text-[#bab6ff]" />
              <h2 className="mt-6 text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
                Proctoring with human review
              </h2>
              <p className="mt-4 text-base leading-7 text-[#d8daf4]">
                A learner who switches tabs might be responding to a system
                prompt. A flag gives the instructor a reason to review the
                session. It never decides the grade.
              </p>
            </div>
            <dl className="divide-y divide-white/20 [&_dt]:font-semibold [&_dd]:mt-1 [&_dd]:text-[#d8daf4]">
              <div className="pb-5">
                <dt>Before the exam</dt>
                <dd>
                  Learners see monitoring requirements and permission checks
                  before they start.
                </dd>
              </div>
              <div className="py-5">
                <dt>During the session</dt>
                <dd>
                  Browser events can be flagged for review. Webcam snapshots
                  require a supported plan, exam settings and camera permission.
                </dd>
              </div>
              <div className="pt-5">
                <dt>After submission</dt>
                <dd>
                  Access to evidence is restricted. Instructors review events in
                  context and control when results are released.
                </dd>
              </div>
            </dl>
          </section>
          <Suspense fallback={<p role="status">Loading plan information…</p>}>
            <Pricing />
          </Suspense>
          <div className="flex flex-wrap justify-between gap-3 pb-6">
            <Suspense fallback={null}>
              <Status />
            </Suspense>
            {process.env.NODE_ENV === "development" && (
              <a href="/preview/admin">Explore development shells</a>
            )}
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}
