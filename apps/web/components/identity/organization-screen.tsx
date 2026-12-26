import { notFound } from "next/navigation";
import { currentUser, currentWorkspace } from "@/lib/current-user";
import { Shell } from "@/components/shell";
import { OrganizationPanel, type OrganizationView } from "./organization-panel";
export async function OrganizationScreen({ view }: { view: OrganizationView }) {
  const me = await currentUser();
  const org = await currentWorkspace();
  if (
    (view === "bank" || view === "monitoring" || view === "assignments") &&
    org?.role !== "instructor"
  )
    notFound();
  if (
    !org ||
    (view !== "dashboard" &&
      (view === "cohorts" ||
      view === "learners" ||
      view === "assessments" ||
      view === "bank" ||
      view === "monitoring" ||
      view === "assignments"
        ? org.role === "learner"
        : org.role !== "admin"))
  )
    notFound();
  return (
    <Shell
      context={org.role}
      info={{
        organization: org.name,
        role: org.role,
        user: me.name,
        userId: me.id,
        organizationId: me.activeOrganizationId,
        platform: me.platform,
      }}
    >
      <OrganizationPanel
        key={org.id + me.id + org.role}
        role={org.role}
        view={view}
        userId={me.id}
        organizationId={org.id}
        organizationName={org.name}
        admin={org.role === "admin"}
      />
    </Shell>
  );
}
