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
      {...(workspace
        ? {
            info: {
              organization: workspace.name,
              role: workspace.role,
              user: me.name,
              userId: me.id,
              organizationId: me.activeOrganizationId,
              platform: me.platform,
            },
          }
        : {})}
    >
      <WorkspacePanel me={me} workspace={workspace} />
      {!workspace && <Link href="/account">Manage account</Link>}
    </Shell>
  );
}
