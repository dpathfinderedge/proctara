import { MemberScreen } from "@/components/identity/member-screen";
export default async function MemberPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MemberScreen memberId={id} />;
}
