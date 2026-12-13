import { notFound } from "next/navigation";
import { Shell } from "@/components/shell";
import { Access, type Flow } from "@/components/identity/access";
import { AssessmentArt } from "@/components/assessment-art";
const titles: Record<Flow, string> = {
  login: "Sign in",
  register: "Create your account",
  "forgot-password": "Recover your account",
  "reset-password": "Choose a new password",
  challenge: "Verify your sign-in",
  join: "Join an organization",
};
export default async function AuthPage({
  params,
}: {
  params: Promise<{ flow: string }>;
}) {
  const { flow } = await params;
  const match = Object.entries(titles).find(([key]) => key === flow);
  if (!match) notFound();
  return (
    <Shell context="auth">
      <div className="grid overflow-hidden rounded-2xl border border-border bg-card shadow-sm md:grid-cols-[.84fr_1.16fr]">
        <div className="hidden flex-col justify-center bg-accent px-8 py-12 md:flex">
          <AssessmentArt />
          <p className="mt-4 text-center text-lg font-semibold tracking-tight text-balance">
            Your training workspace
          </p>
        </div>
        <section className="min-w-0 px-6 py-9 sm:p-10 [&_form_button[type=submit]]:w-full [&_form_button[type=submit]]:justify-self-stretch [&_form_button[type=submit]]:py-3">
          <h1 className="mb-3">{match[1]}</h1>
          {flow === "login" && <p>Enter your account details to continue.</p>}
          <Access flow={match[0] as Flow} />
        </section>
      </div>
    </Shell>
  );
}
