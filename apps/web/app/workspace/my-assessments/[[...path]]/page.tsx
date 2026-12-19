import { notFound } from "next/navigation";
import { z } from "zod";
import { Shell } from "@/components/shell";
import { currentUser, currentWorkspace } from "@/lib/current-user";
import { LearnerPanel } from "@/components/learner/assessments";
export default async function MyAssessments({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const { path } = await params;
  if (path && (path.length !== 1 || !z.uuid().safeParse(path[0]).success))
    notFound();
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
        organizationId: me.activeOrganizationId,
        platform: me.platform,
      }}
    >
      <LearnerPanel
        key={org.id + me.id}
        organizationId={org.id}
        userId={me.id}
        id={path?.[0] ?? null}
      />
    </Shell>
  );
}
