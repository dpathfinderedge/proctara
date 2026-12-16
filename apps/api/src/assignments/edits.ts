import { planMessages } from "./messages.js";
import type { z } from "zod";
import type { assignmentEdit, listQuery } from "@proctara/contracts";
import { author } from "../assessments/drafts.js";
import { eligible, listLearners } from "../identity/cohorts.js";
import { audit, type Tx, type Actor } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { read, present } from "./service.js";

type Edit = z.infer<typeof assignmentEdit>;
type Assignment = Awaited<ReturnType<typeof read>>;
function conflict(message: string): never {
  throw new IdentityError(409, "EDIT_CONFLICT", message);
}
export async function candidates(
  tx: Tx,
  actor: Actor,
  id: string,
  query: z.infer<typeof listQuery>,
) {
  const context = await author(tx, actor);
  await read(tx, context, id);
  return listLearners(tx, actor, query, undefined, id);
}
async function add(tx: Tx, row: Assignment, learners: string[]) {
  const { organizationId, id: assignmentId } = row;
  const count = await tx.membership.count({
    where: {
      ...eligible,
      organizationId,
      id: { in: learners },
      deliveries: { none: { assignmentId, removedAt: null } },
    },
  });
  if (count !== learners.length)
    conflict(
      "The selection includes unavailable or already assigned learners. Refresh the roster.",
    );
  const data = learners.map((membershipId) => ({
    membershipId,
    assignmentId,
    organizationId,
  }));
  // Reinstating a recipient preserves any earlier accommodation and audit history.
  await tx.assignmentRecipient.updateMany({
    where: {
      organizationId,
      assignmentId,
      membershipId: { in: learners },
      removedAt: { not: null },
    },
    data: { removedAt: null },
  });
  await tx.assignmentRecipient.createMany({ data, skipDuplicates: true });
}
function windowFor(row: Assignment, input: Edit) {
  const now = Date.now();
  if (row.closedAt || row.cancelledAt || row.endsAt.getTime() <= now)
    conflict("The regular assignment window has closed.");
  const active = row.startsAt.getTime() <= now;
  if (input.action === "remove" && active)
    conflict("Learners cannot be removed after opening.");
  if (input.action !== "schedule")
    return { startsAt: row.startsAt, endsAt: row.endsAt };
  const startsAt = new Date(input.startsAt),
    endsAt = new Date(input.endsAt);
  if (startsAt >= endsAt) conflict("The deadline must follow the start.");
  if (
    active &&
    (startsAt.getTime() !== row.startsAt.getTime() || endsAt < row.endsAt)
  )
    conflict("Only a later deadline is allowed after opening.");
  if (!active && startsAt.getTime() <= now)
    conflict("Choose a future start time.");
  if (row.releaseAt && endsAt > row.releaseAt)
    conflict("The deadline cannot follow scheduled result release.");
  if (
    startsAt.getTime() === row.startsAt.getTime() &&
    endsAt.getTime() === row.endsAt.getTime() &&
    (input.reminderMinutes ?? row.reminderMinutes) === row.reminderMinutes
  )
    conflict("Change the start, deadline or reminder first.");
  return { startsAt, endsAt };
}

export async function editAssignment(
  tx: Tx,
  actor: Actor,
  id: string,
  input: Edit,
) {
  const context = await author(tx, actor);
  const row = await read(tx, context, id);
  const { organizationId } = row;
  if (row.revision !== input.revision)
    throw new IdentityError(
      409,
      "STALE_ASSIGNMENT",
      "The assignment changed. Reload it and review your changes.",
    );
  const { startsAt, endsAt } = windowFor(row, input);
  if (input.action === "add") await add(tx, row, input.learners);
  if (input.action === "remove") {
    if (row._count.recipients <= 1)
      conflict("Keep at least one learner or cancel the assignment.");
    const removed = await tx.assignmentRecipient.updateMany({
      where: {
        organizationId,
        assignmentId: id,
        membershipId: input.membershipId,
        removedAt: null,
      },
      data: { removedAt: new Date() },
    });
    if (!removed.count) throw denied();
  }
  // Individual deadlines can only grow, so the maximum over retained revisions is current.
  const latest = await tx.accommodation.aggregate({
    where: { organizationId, assignmentId: id, recipient: { removedAt: null } },
    _max: { deadline: true },
  });
  const last = latest._max.deadline;
  const revision = row.revision + 1;
  windowFor(row, input);
  const changed = await tx.assignment.update({
    where: { id, organizationId, revision: input.revision },
    data: {
      startsAt,
      endsAt,
      revision,
      reminderMinutes:
        input.action === "schedule"
          ? (input.reminderMinutes ?? row.reminderMinutes)
          : row.reminderMinutes,
      extendedUntil: last && last > endsAt ? last : null,
    },
  });
  if (input.action === "schedule") {
    if (endsAt > row.endsAt)
      await tx.$executeRaw`UPDATE "ExamAttempt"
      SET "deadline"=LEAST("durationEnd",${endsAt})
      WHERE "organizationId"=${organizationId} AND "assignmentId"=${id}
      AND "finishedAt" IS NULL AND "deadline"<${endsAt} AND "deadline">clock_timestamp() AT TIME ZONE 'UTC'`;
    const sameDates =
      startsAt.getTime() === row.startsAt.getTime() &&
      endsAt.getTime() === row.endsAt.getTime();
    await planMessages(tx, changed, sameDates ? "preferences" : "changed");
  } else if (input.action === "remove")
    await planMessages(tx, changed, "removed", [input.membershipId]);
  else await planMessages(tx, changed, "assigned", input.learners);
  const entry = await tx.assignmentChange.create({
    data: {
      organizationId,
      assignmentId: id,
      revision,
      previousStart: row.startsAt,
      previousEnd: row.endsAt,
      change: { ...input, previousReminderMinutes: row.reminderMinutes },
    },
  });
  await audit(
    tx,
    actor.user.id,
    organizationId,
    "assignment." + input.action + ".updated",
    entry.id,
  );
  return present(await read(tx, context, id));
}
