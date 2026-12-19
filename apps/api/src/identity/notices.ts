import type { z } from "zod";
import type { noticeQuery } from "@proctara/contracts";
import { denied } from "./errors.js";
import type { Actor, Tx } from "./tenancy.js";

export async function noticeCount(tx: Tx, actor: Actor) {
  const userId = actor.user.id;
  return {
    userId,
    unread: await tx.notice.count({ where: { userId, readAt: null } }),
  };
}

export async function notices(
  tx: Tx,
  actor: Actor,
  { after, unread }: z.infer<typeof noticeQuery>,
) {
  const userId = actor.user.id;
  if (
    after &&
    !(await tx.notice.findFirst({
      where: { userId, id: after },
      select: { id: true },
    }))
  )
    throw denied();
  const rows = await tx.notice.findMany({
    where: { userId, ...(unread ? { readAt: null } : {}) },
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    take: 11,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, message: true, createdAt: true, readAt: true },
  });
  return {
    ...(await noticeCount(tx, actor)),
    items: rows.slice(0, 10),
    next: rows.length > 10 ? rows[9]?.id : null,
  };
}

export async function readNotice(tx: Tx, actor: Actor, id: string) {
  const where = { id, userId: actor.user.id };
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
