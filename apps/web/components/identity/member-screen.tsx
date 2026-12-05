import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser, currentWorkspace } from "@/lib/current-user";
import { Shell } from "@/components/shell";
import { MemberAdmin } from "./members";
export async function MemberScreen({ memberId }: { memberId?: string }) {
  const me = await currentUser();
  const workspace = await currentWorkspace();
  if (!workspace || workspace.role !== "admin") notFound();
  return (
    <Shell
      context="admin"
      links={
        <nav aria-label="Workspace navigation">
          <Link href="/workspace">Workspace</Link>
          <Link href="/workspace/members" aria-current="page">
            Members
          </Link>
          <Link href="/account">Account</Link>
        </nav>
      }
    >
      <MemberAdmin
        userId={me.id}
        email={me.email}
        organizationId={workspace.id}
        organizationName={workspace.name}
        memberId={memberId}
      />
    </Shell>
  );
}
