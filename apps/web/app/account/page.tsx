import Link from "next/link";
import { Shell } from "@/components/shell";
import { currentUser } from "@/lib/current-user";
import { Account } from "@/components/identity/account";
export default async function AccountPage() {
  const me = await currentUser();
  return (
    <Shell context="auth">
      <h1>Account settings</h1>
      <Link href="/workspace">Back to workspace</Link>
      <Account me={me} />
    </Shell>
  );
}
