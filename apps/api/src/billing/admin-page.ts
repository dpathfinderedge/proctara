import type { Tx } from "../identity/tenancy.js";
import { billingAdmin } from "./invoice-notice-policy.js";

export const batch = 25;
export async function adminPage(
  tx: Tx,
  organizationId: string,
  afterMember: string | null,
) {
  const admins = await tx.membership.findMany({
    where: {
      organizationId,
      ...billingAdmin,
      ...(afterMember ? { id: { gt: afterMember } } : {}),
    },
    select: { id: true, userId: true, user: { select: { email: true } } },
    orderBy: { id: "asc" },
    take: batch + 1,
  });
  const page = admins.slice(0, batch);
  return {
    page,
    next: admins.length > batch ? (page.at(-1)?.id ?? null) : null,
  };
}
