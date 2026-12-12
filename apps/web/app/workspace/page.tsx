import Link from "next/link";
import { Shell } from "@/components/shell";
import { currentUser, currentWorkspace } from "@/lib/current-user";
import { WorkspacePanel } from "@/components/identity/workspace";
export default async function WorkspacePage() {
  const me = await currentUser();
  const workspace = me.activeOrganizationId ? await currentWorkspace() : null;
  return (
    <Shell
      context={workspace?.role ?? "auth"}
      links={
        <nav aria-label="Workspace navigation">
          <Link href="/workspace">Workspace</Link>
          {workspace?.role === "instructor" && (
            <Link href="/workspace/assessments">Assessments</Link>
          )}
          {workspace?.role === "admin" && (
            <>
              <Link href="/workspace/dashboard">Dashboard</Link>
              <Link href="/workspace/members">Members</Link>
              <Link href="/workspace/settings">Organization settings</Link>
              <Link href="/workspace/audit">Audit log</Link>
            </>
          )}
          {workspace && workspace.role !== "learner" && (
            <>
              <Link href="/workspace/learners">Learners</Link>
              <Link href="/workspace/cohorts">Cohorts</Link>
            </>
          )}
          <Link href="/account">Account</Link>
          {me.platform && <Link href="/platform">Platform</Link>}
        </nav>
      }
    >
      <WorkspacePanel me={me} workspace={workspace} />
      {!workspace && <Link href="/account">Manage account</Link>}
    </Shell>
  );
}
