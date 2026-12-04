import { notFound } from "next/navigation";
import { Shell } from "@/components/shell";
import { Access, type Flow } from "@/components/identity/access";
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
      <h1>{match[1]}</h1>
      <Access flow={match[0] as Flow} />
    </Shell>
  );
}
