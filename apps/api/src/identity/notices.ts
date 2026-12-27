import {
  billingAdmin,
  currentInvoiceNotice,
} from "../billing/invoice-notice-policy.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { z } from "zod";
import type { noticeQuery } from "@proctara/contracts";
import { denied } from "./errors.js";
import type { Actor, Tx } from "./tenancy.js";

// Existing account messages remain available across workspaces. Invoice
// messages require current admin access in the active workspace on every read.
export function visibleNotices(actor: Actor): Prisma.NoticeWhereInput {
  const { activeOrganizationId, user, secondFactorVerified } = actor;
  const account = { billingOrganizationId: null };
  if (!activeOrganizationId) return { userId: user.id, ...account };
  return {
    userId: user.id,
    OR: [
      account,
      {
        billingOrganizationId: activeOrganizationId,
        billingMember: {
          ...billingAdmin,
          ...(user.twoFactorEnabled && secondFactorVerified
            ? {}
            : { organization: { requireAdminMfa: false } }),
        },
        billingDispatch: currentInvoiceNotice(new Date()),
      },
    ],
  };
}
export async function noticeCount(tx: Tx, actor: Actor) {
  const userId = actor.user.id;
  return {
    userId,
    unread: await tx.notice.count({
      where: { ...visibleNotices(actor), readAt: null },
    }),
  };
}

export async function notices(
  tx: Tx,
  actor: Actor,
  { after, unread }: z.infer<typeof noticeQuery>,
) {
  const scope = visibleNotices(actor);
  if (
    after &&
    !(await tx.notice.findFirst({
      where: { ...scope, id: after },
      select: { id: true },
    }))
  )
    throw denied();
  const rows = await tx.notice.findMany({
    where: { ...scope, ...(unread ? { readAt: null } : {}) },
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    take: 11,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      message: true,
      createdAt: true,
      readAt: true,
      billingInvoiceId: true,
    },
  });
  return {
    ...(await noticeCount(tx, actor)),
    items: rows.slice(0, 10).map(({ billingInvoiceId, ...item }) => ({
      ...item,
      ...(billingInvoiceId ? { target: "billing" as const } : {}),
    })),
    next: rows.length > 10 ? rows[9]?.id : null,
  };
}

export async function readNotice(tx: Tx, actor: Actor, id: string) {
  const where = { id, ...visibleNotices(actor) };
  const result = await tx.notice.updateMany({
    where: { ...where, readAt: null },
    data: { readAt: new Date() },
  });
  if (
    !result.count &&
    !(await tx.notice.findFirst({ where, select: { id: true } }))
  )
    throw denied();
  return { id };
}
