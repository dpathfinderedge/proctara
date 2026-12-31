import {
  billingAdmin,
  currentInvoiceNotice,
} from "../billing/invoice-notice-policy.js";
import type { Prisma } from "../generated/prisma/client.js";
import type { z } from "zod";
import type { noticeQuery } from "@proctara/contracts";
import { denied } from "./errors.js";
import type { Actor, Tx } from "./tenancy.js";

// Existing account messages remain available across workspaces. Billing
// messages require current admin access in the active workspace on every read.
export function visibleNotices(actor: Actor): Prisma.NoticeWhereInput {
  const { activeOrganizationId, user, secondFactorVerified } = actor;
  const account = {
    billingOrganizationId: null,
    subscriptionOrganizationId: null,
  };
  if (!activeOrganizationId) return { userId: user.id, ...account };
  const admin = {
    ...billingAdmin,
    organization: {
      access: "active" as const,
      ...(user.twoFactorEnabled && secondFactorVerified
        ? {}
        : { requireAdminMfa: false }),
    },
  };
  return {
    userId: user.id,
    OR: [
      account,
      {
        billingOrganizationId: activeOrganizationId,
        billingMember: admin,
        billingDispatch: currentInvoiceNotice(new Date()),
      },
      {
        subscriptionOrganizationId: activeOrganizationId,
        subscriptionMember: admin,
        subscriptionChange: {
          OR: [
            {
              state: "expired",
              organization: { subscriptionState: "expired" },
            },
            {
              state: "pastDue",
              periodEnd: { gt: new Date() },
              organization: {
                subscriptionState: "pastDue",
                periodEnd: { gt: new Date() },
              },
            },
            {
              state: "trial",
              periodEnd: { gt: new Date() },
              organization: {
                subscriptionState: "trial",
                periodEnd: { gt: new Date() },
              },
            },
          ],
        },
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
      subscriptionChangeId: true,
    },
  });
  return {
    ...(await noticeCount(tx, actor)),
    items: rows
      .slice(0, 10)
      .map(({ billingInvoiceId, subscriptionChangeId, ...item }) => ({
        ...item,
        ...(billingInvoiceId || subscriptionChangeId
          ? { target: "billing" as const }
          : {}),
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
