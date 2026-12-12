import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser, currentWorkspace } from "@/lib/current-user";
import { Shell } from "@/components/shell";
import { OrganizationPanel, type OrganizationView } from "./organization-panel";
export async function OrganizationScreen({ view }: { view: OrganizationView }) {
  const me = await currentUser();
  const org = await currentWorkspace();
  if (view === "assessments" && org?.role !== "instructor") notFound();
  if (
    !org ||
    (view === "cohorts" || view === "learners" || view === "assessments"
      ? org.role === "learner"
      : org.role !== "admin")
  )
    notFound();
  return (
    <Shell
      context={org.role}
      links={
        <nav aria-label="Workspace navigation">
          <Link href="/workspace">Workspace</Link>
          {org.role === "instructor" && (
            <Link href="/workspace/assessments">Assessments</Link>
          )}
          {org.role === "admin" && (
            <>
              <Link href="/workspace/dashboard">Dashboard</Link>
              <Link href="/workspace/members">Members</Link>
              <Link href="/workspace/settings">Organization settings</Link>
              <Link href="/workspace/audit">Audit log</Link>
            </>
          )}
          <Link href="/workspace/learners">Learners</Link>
          <Link href="/workspace/cohorts">Cohorts</Link>
          <Link href="/account">Account</Link>
        </nav>
      }
    >
      <OrganizationPanel
        key={org.id}
        view={view}
        userId={me.id}
        organizationId={org.id}
        organizationName={org.name}
        admin={org.role === "admin"}
      />
    </Shell>
  );
}
