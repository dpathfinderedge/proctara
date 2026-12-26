import { notFound } from "next/navigation";
import { Shell } from "@/components/shell";
import { currentUser, currentWorkspace } from "@/lib/current-user";
import { PerformancePanel } from "@/components/analytics/performance-panel";
export default async function Analytics() {
  const me = await currentUser();
  const org = await currentWorkspace();
  if (!org || org.role === "learner" || org.id !== me.activeOrganizationId)
    notFound();
  return (
    <Shell
      context={org.role}
      info={{
        role: org.role,
        organization: org.name,
        user: me.name,
        userId: me.id,
        organizationId: org.id,
        platform: me.platform,
      }}
    >
      <PerformancePanel
        key={org.id + me.id + org.role}
        userId={me.id}
        organizationId={org.id}
        admin={org.role === "admin"}
      />
    </Shell>
  );
}
