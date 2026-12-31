import { draftSettings } from "@proctara/contracts";
import type { Tx } from "../identity/tenancy.js";
import { eligible } from "../identity/cohorts.js";

type Change =
  | "assigned"
  | "changed"
  | "timing"
  | "removed"
  | "cancelled"
  | "closed"
  | "preferences";
type Window = {
  id: string;
  organizationId: string;
  startsAt: Date;
  endsAt: Date;
  reminderMinutes: number;
};
const minute = 60000;

// Mutations hold the organization lock. Replacing the pending message IDs
// also invalidates encrypted mail that has not reached its provider yet.
export async function planMessages(
  tx: Tx,
  row: Window,
  change: Change,
  ids?: string[],
) {
  const { organizationId, id: assignmentId } = row;
  const where = {
    organizationId,
    assignmentId,
    ...(ids ? { membershipId: { in: ids } } : {}),
  };
  const remindersOnly = change === "preferences";
  const stopped =
    change === "cancelled" || change === "closed" || change === "removed";
  const now = new Date();
  let cursor: string | undefined;
  for (;;) {
    const recipients: {
      membershipId: string;
      accommodations: { deadline: Date }[];
    }[] = await tx.assignmentRecipient.findMany({
      where: {
        ...where,
        ...(change === "removed" ? {} : { removedAt: null }),
        ...(cursor ? { membershipId: { gt: cursor } } : {}),
      },
      orderBy: { membershipId: "asc" },
      take: 250,
      select: {
        membershipId: true,
        accommodations: {
          take: 1,
          orderBy: { revision: "desc" },
          select: { deadline: true },
        },
      },
    });
    if (!recipients.length) return;
    const members: string[] = recipients.map((r) => r.membershipId);
    await tx.assignmentMessage.deleteMany({
      where: {
        organizationId,
        assignmentId,
        membershipId: { in: members },
        ...(remindersOnly ? { kind: { in: ["start", "deadline"] } } : {}),
      },
    });
    const data = recipients.flatMap(({ membershipId, accommodations }) => {
      const target = { membershipId, assignmentId, organizationId };
      const pending: {
        membershipId: string;
        assignmentId: string;
        organizationId: string;
        kind: string;
        dueAt: Date;
      }[] = [];
      if (!remindersOnly) pending.push({ ...target, kind: change, dueAt: now });
      if (!stopped && row.reminderMinutes) {
        const offset = row.reminderMinutes * minute;
        const start = new Date(row.startsAt.getTime() - offset);
        const deadline = new Date(
          Math.max(
            row.endsAt.getTime(),
            accommodations[0]?.deadline.getTime() ?? 0,
          ) - offset,
        );
        if (start > now)
          pending.push({ ...target, kind: "start", dueAt: start });
        if (deadline > now && deadline >= row.startsAt)
          pending.push({ ...target, kind: "deadline", dueAt: deadline });
      }
      return pending;
    });
    if (data.length) await tx.assignmentMessage.createMany({ data });
    if (recipients.length < 250) return;
    cursor = members.at(-1);
  }
}

const headings: Record<string, string> = {
  assigned: "New assignment",
  changed: "Assignment schedule updated",
  timing: "Individual timing updated",
  removed: "Assignment access removed",
  cancelled: "Assignment cancelled",
  closed: "Assignment closed",
  start: "Assignment opens soon",
  deadline: "Assignment due soon",
};
export async function currentMessage(
  tx: Pick<Tx, "assignmentMessage">,
  id: string,
) {
  const event = await tx.assignmentMessage.findFirst({
    where: {
      id,
      recipient: {
        membership: { ...eligible, organization: { access: "active" } },
      },
    },
    select: {
      kind: true,
      recipient: {
        select: {
          removedAt: true,
          membership: {
            select: {
              user: {
                select: { id: true, email: true, optionalNotices: true },
              },
              organization: { select: { name: true, timezone: true } },
            },
          },
          assignment: {
            select: {
              startsAt: true,
              endsAt: true,
              version: { select: { settings: true } },
            },
          },
          accommodations: {
            take: 1,
            orderBy: { revision: "desc" },
            select: { deadline: true, extraMinutes: true },
          },
        },
      },
    },
  });
  if (!event) return;
  const { kind, recipient } = event;
  const {
    membership: { user, organization },
    assignment,
    accommodations,
  } = recipient;
  if ((kind === "removed") !== !!recipient.removedAt) return;
  const reminder = kind === "start" || kind === "deadline";
  if (reminder && !user.optionalNotices) return;
  const end = new Date(
    Math.max(
      assignment.endsAt.getTime(),
      accommodations[0]?.deadline.getTime() ?? 0,
    ),
  );
  const terminal = ["closed", "cancelled", "removed"].includes(kind);
  if (
    !terminal &&
    Date.now() >= (kind === "start" ? assignment.startsAt : end).getTime()
  )
    return;
  const { title, durationMinutes } = draftSettings.parse(
    assignment.version.settings,
  );
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: organization.timezone,
    dateStyle: "medium",
    timeStyle: "short",
  });
  const window = terminal
    ? ""
    : " Starts " +
      format.format(assignment.startsAt) +
      ". Due " +
      format.format(end) +
      " (" +
      organization.timezone +
      "). Allowed time " +
      (durationMinutes + (accommodations[0]?.extraMinutes ?? 0)) +
      " minutes.";
  const subject = headings[kind];
  if (!subject) throw Error("Unknown assignment message");
  return {
    userId: user.id,
    to: user.email,
    subject,
    text: subject + " · " + organization.name + " · " + title + "." + window,
  };
}
