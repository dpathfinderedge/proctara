import type { z } from "zod";
import { alertPage, type alertQuery } from "@proctara/contracts";
import type { Actor, Tx } from "../identity/tenancy.js";
import { denied } from "../identity/errors.js";
import { readSignalAccess, signalAccess } from "./signal-reviews.js";

const size = 8;
export async function alerts(
  tx: Tx,
  actor: Actor,
  id: string,
  { after, kind, unread }: z.infer<typeof alertQuery>,
) {
  const { assignment, where } = await readSignalAccess(tx, actor, id);
  if (
    !(await tx.assignment.findFirst({
      where: assignment,
      select: { id: true },
    }))
  )
    throw denied();
  const filtered = { ...where, kind: kind ?? { not: "snapshot" } };
  // A read acknowledgement can move the cursor out of the unread list.
  if (
    after &&
    !(await tx.browserSignal.findFirst({
      where: { ...filtered, id: after },
      select: { id: true },
    }))
  )
    throw denied();
  const rows = await tx.browserSignal.findMany({
    where: { ...filtered, ...(unread ? { readAt: null } : {}) },
    orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
    take: size + 1,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
    select: {
      id: true,
      kind: true,
      recordedAt: true,
      readAt: true,
      attempt: {
        select: {
          number: true,
          recipient: {
            select: {
              membership: { select: { user: { select: { name: true } } } },
            },
          },
        },
      },
    },
  });
  return alertPage.parse({
    unread: await tx.browserSignal.count({
      where: { ...where, kind: { not: "snapshot" }, readAt: null },
    }),
    items: rows.slice(0, size).map((r) => ({
      id: r.id,
      kind: r.kind,
      recordedAt: r.recordedAt.toISOString(),
      readAt: r.readAt?.toISOString() ?? null,
      attempt: r.attempt.number,
      learner: r.attempt.recipient.membership.user.name,
    })),
    next: rows.length > size ? rows[size - 1]?.id : null,
  });
}

export async function markAlertRead(
  tx: Tx,
  actor: Actor,
  id: string,
  signalId: string,
) {
  const { where } = await signalAccess(tx, actor, id);
  const filter = { ...where, kind: { not: "snapshot" }, id: signalId };
  const updated = await tx.browserSignal.updateMany({
    where: { ...filter, readAt: null },
    data: { readAt: new Date() },
  });
  if (
    !updated.count &&
    !(await tx.browserSignal.findFirst({ where: filter, select: { id: true } }))
  )
    throw denied();
  return { signalId };
}
