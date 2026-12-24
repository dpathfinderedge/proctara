import { notFound } from "next/navigation";
import { Shell } from "@/components/shell";
import { currentUser, currentWorkspace } from "@/lib/current-user";
import { ResultsPanel } from "@/components/learner/results";

export default async function Results() {
  const me = await currentUser();
  const org = await currentWorkspace();
  if (!org || org.role !== "learner" || me.activeOrganizationId !== org.id)
    notFound();
  return (
    <Shell
      context="learner"
      info={{
        role: org.role,
        organization: org.name,
        user: me.name,
        userId: me.id,
        organizationId: org.id,
        platform: me.platform,
      }}
    >
      <ResultsPanel
        key={org.id + me.id}
        organizationId={org.id}
        userId={me.id}
      />
    </Shell>
  );
}
