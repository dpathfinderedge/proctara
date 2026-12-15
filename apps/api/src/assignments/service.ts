import { createHash } from "node:crypto";
import type { z } from "zod";
import {
  assignmentDefaults,
  assignmentRow,
  assignmentReview,
  draftSettings,
  type reviewRequest,
  type scheduleRequest,
  type assignmentQuery,
} from "@proctara/contracts";
import { author } from "../assessments/drafts.js";
import { eligible } from "../identity/cohorts.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";

type Query = z.infer<typeof assignmentQuery>;
type Context = Awaited<ReturnType<typeof author>>;
const versionFields = { number: true, settings: true };
const fields = {
  version: { select: versionFields },
  _count: { select: { recipients: true } },
};
const user = { select: { name: true, email: true } };
const size = 20;
function snapshot(version: { number: number; settings: unknown }) {
  const { title, durationMinutes } = draftSettings.parse(version.settings);
  return { title, durationMinutes, number: version.number };
}
function owned({ scope }: Context) {
  return { organizationId: scope.organizationId, version: { draft: scope } };
}
async function resolve(
  tx: Tx,
  { scope, org }: Context,
  { input, after }: z.infer<typeof reviewRequest>,
) {
  const { organizationId } = scope;
  const { cohorts, learners, everyone } = input;
  const version = await tx.assessmentVersion.findFirst({
    where: {
      id: input.versionId,
      organizationId,
      draft: { ...scope, archivedAt: null },
    },
    select: versionFields,
  });
  if (!version) throw denied();
  if (Date.parse(input.endsAt) <= Date.now())
    throw new IdentityError(409, "PAST_DEADLINE", "Choose a future deadline.");
  if (
    cohorts.length &&
    (!org.plan.capabilities.includes("cohortManagement") ||
      (await tx.cohort.count({
        where: { organizationId, id: { in: cohorts }, archivedAt: null },
      })) !== cohorts.length)
  )
    throw denied();
  const direct = new Set(learners);
  const ids: string[] = [];
  const items: z.infer<typeof assignmentReview>["items"] = [];
  const digest = createHash("sha256").update(JSON.stringify({ scope, input }));
  let cursor: string | undefined;
  const batch = 500;
  // A single ordered membership scan deduplicates overlapping cohorts and individuals.
  while (true) {
    const rows: { id: string; user: { name: string; email: string } }[] =
      await tx.membership.findMany({
        where: {
          organizationId,
          ...eligible,
          ...(cursor ? { id: { gt: cursor } } : {}),
          ...(everyone
            ? {}
            : {
                OR: [
                  { id: { in: learners } },
                  {
                    cohorts: {
                      some: { organizationId, cohortId: { in: cohorts } },
                    },
                  },
                ],
              }),
        },
        select: { id: true, user },
        orderBy: { id: "asc" },
        take: batch,
      });
    for (const row of rows) {
      direct.delete(row.id);
      ids.push(row.id);
      digest.update(JSON.stringify([row.id, row.user.name, row.user.email]));
      if (items.length <= size && (!after || row.id > after))
        items.push({ id: row.id, ...row.user });
    }
    if (rows.length < batch) break;
    cursor = rows.at(-1)?.id;
  }
  if (direct.size) throw denied();
  if (!ids.length)
    throw new IdentityError(
      409,
      "EMPTY_ROSTER",
      "No eligible learners. Check your selection.",
    );
  const summary = assignmentReview.parse({
    ...snapshot(version),
    count: ids.length,
    hash: digest.digest("hex"),
    items: items.slice(0, size),
    next: items.length > size ? items[size - 1]?.id : null,
  });
  return { summary, ids };
}
export async function defaults(tx: Tx, actor: Actor) {
  const { org } = await author(tx, actor);
  return assignmentDefaults.parse({
    attemptLimit: org.defaultAttempts,
    release: org.defaultReleasePolicy,
    canUseCohorts: org.plan.capabilities.includes("cohortManagement"),
  });
}
export async function review(
  tx: Tx,
  actor: Actor,
  request: z.infer<typeof reviewRequest>,
) {
  return (await resolve(tx, await author(tx, actor), request)).summary;
}
async function read(tx: Tx, context: Context, id: string) {
  const row = await tx.assignment.findFirst({
    where: { ...owned(context), id },
    include: fields,
  });
  if (!row) throw denied();
  return row;
}
function present(row: Awaited<ReturnType<typeof read>>) {
  const now = Date.now();
  return assignmentRow.parse({
    id: row.id,
    versionId: row.versionId,
    ...snapshot(row.version),
    count: row._count.recipients,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    releaseAt: row.releaseAt?.toISOString() ?? null,
    attemptLimit: row.attemptLimit,
    release: row.release,
    instructions: row.instructions,
    navigation: row.navigation,
    security: row.security,
    status: row.cancelledAt
      ? "cancelled"
      : row.closedAt || row.endsAt.getTime() <= now
        ? "closed"
        : row.startsAt.getTime() > now
          ? "scheduled"
          : "active",
  });
}
export async function schedule(
  tx: Tx,
  actor: Actor,
  request: z.infer<typeof scheduleRequest>,
) {
  const context = await author(tx, actor);
  const { organizationId } = context.scope;
  const { input, hash } = request;
  const {
    id,
    versionId,
    startsAt,
    endsAt,
    attemptLimit,
    instructions,
    navigation,
    security,
    release,
    releaseAt,
  } = input;
  // Bind retries to this exact confirmation even when membership has since changed.
  const reviewHash = createHash("sha256")
    .update(JSON.stringify(request))
    .digest("hex");
  const previous = await tx.assignment.findFirst({
    where: { ...owned(context), id },
    include: fields,
  });
  if (previous) {
    if (previous.reviewHash !== reviewHash)
      throw new IdentityError(
        409,
        "ASSIGNMENT_EXISTS",
        "This assignment was already scheduled.",
      );
    return present(previous);
  }
  const { ids, summary } = await resolve(tx, context, { input });
  if (hash !== summary.hash)
    throw new IdentityError(
      409,
      "ROSTER_CHANGED",
      "Recipients or settings changed. Review again before scheduling.",
    );
  await tx.assignment.create({
    data: {
      id,
      organizationId,
      versionId,
      startsAt,
      endsAt,
      attemptLimit,
      instructions,
      navigation,
      security,
      release,
      releaseAt,
      reviewHash,
    },
  });
  for (let i = 0; i < ids.length; i += 500)
    await tx.assignmentRecipient.createMany({
      data: ids.slice(i, i + 500).map((membershipId) => ({
        organizationId,
        assignmentId: id,
        membershipId,
      })),
    });
  await audit(tx, actor.user.id, organizationId, "assignment.scheduled", id);
  return present(await read(tx, context, id));
}
export async function list(tx: Tx, actor: Actor, { after }: Query) {
  const context = await author(tx, actor);
  const rows = await tx.assignment.findMany({
    where: { ...owned(context), ...(after ? { id: { gt: after } } : {}) },
    include: fields,
    take: size + 1,
    orderBy: { id: "asc" },
  });
  return {
    items: rows.slice(0, size).map(present),
    next: rows.length > size ? rows[size - 1]?.id : null,
  };
}
export async function detail(
  tx: Tx,
  actor: Actor,
  id: string,
  { after }: Query,
) {
  const context = await author(tx, actor);
  const assignment = present(await read(tx, context, id));
  const rows = await tx.assignmentRecipient.findMany({
    where: {
      organizationId: context.scope.organizationId,
      assignmentId: id,
      ...(after ? { membershipId: { gt: after } } : {}),
    },
    select: { membershipId: true, membership: { select: { user } } },
    orderBy: { membershipId: "asc" },
    take: size + 1,
  });
  return {
    assignment,
    items: rows
      .slice(0, size)
      .map((r) => ({ id: r.membershipId, ...r.membership.user })),
    next: rows.length > size ? rows[size - 1]?.membershipId : null,
  };
}
export async function stop(
  tx: Tx,
  actor: Actor,
  id: string,
  action: "cancel" | "close",
) {
  const context = await author(tx, actor);
  const current = present(await read(tx, context, id));
  if (current.status === (action === "cancel" ? "cancelled" : "closed"))
    return current;
  if (current.status !== (action === "cancel" ? "scheduled" : "active"))
    throw new IdentityError(
      409,
      "STATE_CHANGED",
      "Availability changed. Refresh the assignment.",
    );
  const now = new Date();
  const changed = await tx.assignment.update({
    where: { id, organizationId: context.scope.organizationId },
    data: action === "cancel" ? { cancelledAt: now } : { closedAt: now },
    include: fields,
  });
  await audit(
    tx,
    actor.user.id,
    context.scope.organizationId,
    action === "cancel" ? "assignment.cancelled" : "assignment.closed",
    id,
  );
  return present(changed);
}
