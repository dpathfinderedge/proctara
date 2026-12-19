import Link from "next/link";
import { Shell } from "@/components/shell";
import { currentUser, currentWorkspace } from "@/lib/current-user";
import { Account } from "@/components/identity/account";
import { ProfileImage } from "@/components/identity/profile-image";
export default async function AccountPage() {
  const me = await currentUser();
  const org = me.activeOrganizationId ? await currentWorkspace() : null;
  return (
    <Shell
      context={org?.role ?? "auth"}
      {...(org
        ? {
            info: {
              organization: org.name,
              role: org.role,
              user: me.name,
              userId: me.id,
              organizationId: me.activeOrganizationId,
              platform: me.platform,
            },
          }
        : {})}
    >
      <div className="grid gap-5">
        <h1>Account settings</h1>
        <Link href="/workspace">Back to workspace</Link>
        <Account me={me} />
        {me.activeOrganizationId && (
          <ProfileImage
            key={me.activeOrganizationId}
            organizationId={me.activeOrganizationId}
            userId={me.id}
          />
        )}
      </div>
    </Shell>
  );
}
