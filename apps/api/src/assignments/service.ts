import { sessionIndex } from "./monitoring.js";
import { monitoringDetail, type monitorQuery } from "@proctara/contracts";
import { finalize } from "./finalization.js";
import { canMonitor } from "../identity/entitlements.js";
import { Prisma } from "../generated/prisma/client.js";
import { planMessages } from "./messages.js";
import { createHash } from "node:crypto";
import type { z } from "zod";
import {
  type accommodationRequest,
  assignmentDefaults,
  attemptSnapshot,
  assignmentRow,
  assignmentReview,
  draftSettings,
  type reviewRequest,
  type scheduleRequest,
  type assignmentQuery,
} from "@proctara/contracts";
import { author, readAuthor } from "../assessments/drafts.js";
import { eligible } from "../identity/cohorts.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";

type Query = z.infer<typeof assignmentQuery>;
type Context = Awaited<ReturnType<typeof author>>;
const versionFields = { number: true, settings: true, draftId: true };
const fields = {
  version: { select: versionFields },
  _count: { select: { recipients: { where: { removedAt: null } } } },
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
function canCheckWebcam(org: Context["org"], development: boolean) {
  return (
    development &&
    canMonitor(org.plan) &&
    org.plan.capabilities.includes("webcamProctoring")
  );
}
async function resolve(
  tx: Tx,
  { scope, org }: Context,
  { input, after }: z.infer<typeof reviewRequest>,
  development: boolean,
) {
  const { organizationId } = scope;
  const { cohorts, learners, everyone } = input;
  if (input.security === "webcam" && !canCheckWebcam(org, development))
    throw denied();
  if (input.security === "browser" && !canMonitor(org.plan)) throw denied();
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
export async function defaults(tx: Tx, actor: Actor, development = false) {
  const { org } = await author(tx, actor);
  return assignmentDefaults.parse({
    canCheckWebcam: canCheckWebcam(org, development),
    canUseBrowser: canMonitor(org.plan),
    attemptLimit: org.defaultAttempts,
    release: org.defaultReleasePolicy,
    canUseCohorts: org.plan.capabilities.includes("cohortManagement"),
  });
}
export async function review(
  tx: Tx,
  actor: Actor,
  request: z.infer<typeof reviewRequest>,
  development = false,
) {
  return (await resolve(tx, await author(tx, actor), request, development))
    .summary;
}
export async function read(tx: Tx, context: Context, id: string) {
  const row = await tx.assignment.findFirst({
    where: { ...owned(context), id },
    include: fields,
  });
  if (!row) throw denied();
  return row;
}
export function present(row: Awaited<ReturnType<typeof read>>) {
  const now = Date.now();
  return assignmentRow.parse({
    id: row.id,
    versionId: row.versionId,
    ...snapshot(row.version),
    revision: row.revision,
    count: row._count.recipients,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    extendedUntil: row.extendedUntil?.toISOString() ?? null,
    releaseAt: row.releaseAt?.toISOString() ?? null,
    attemptLimit: row.attemptLimit,
    reminderMinutes: row.reminderMinutes,
    release: row.release,
    instructions: row.instructions,
    navigation: row.navigation,
    security: row.security,
    browserControls: row.browserControls,
    canEditSchedule:
      !row.closedAt && !row.cancelledAt && row.endsAt.getTime() > now,
    status: row.cancelledAt
      ? "cancelled"
      : row.closedAt || (row.extendedUntil ?? row.endsAt).getTime() <= now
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
  development = false,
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
  const { ids, summary } = await resolve(tx, context, { input }, development);
  if (hash !== summary.hash)
    throw new IdentityError(
      409,
      "ROSTER_CHANGED",
      "Recipients or settings changed. Review again before scheduling.",
    );
  const created = await tx.assignment.create({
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
      browserControls: input.browserControls,
      release,
      releaseAt,
      reminderMinutes: input.reminderMinutes,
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
  await planMessages(tx, created, "assigned");
  await audit(tx, actor.user.id, organizationId, "assignment.scheduled", id);
  return present(await read(tx, context, id));
}
export async function liveAssignments(tx: Tx, actor: Actor, { after }: Query) {
  const context = await readAuthor(tx, actor);
  if (!canMonitor(context.org.plan))
    return { enabled: false, items: [], next: null };
  const now = new Date();
  const rows = await tx.assignment.findMany({
    where: {
      ...owned(context),
      startsAt: { lte: now },
      closedAt: null,
      cancelledAt: null,
      OR: [{ endsAt: { gt: now } }, { extendedUntil: { gt: now } }],
      ...(after ? { id: { gt: after } } : {}),
    },
    include: fields,
    take: size + 1,
    orderBy: { id: "asc" },
  });
  return {
    enabled: true,
    items: rows.slice(0, size).map(present),
    next: rows.length > size ? rows[size - 1]?.id : null,
  };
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
export const latest = {
  orderBy: { revision: "desc" },
  take: 1,
  select: { revision: true, extraMinutes: true, deadline: true },
} as const;
export function timing(
  last: { revision: number; extraMinutes: number; deadline: Date } | undefined,
  endsAt: string,
) {
  return {
    revision: last?.revision ?? 0,
    extraMinutes: last?.extraMinutes ?? 0,
    deadline:
      last && last.deadline.getTime() > Date.parse(endsAt)
        ? last.deadline.toISOString()
        : endsAt,
  };
}
export async function accommodate(
  tx: Tx,
  actor: Actor,
  id: string,
  input: z.infer<typeof accommodationRequest>,
) {
  const context = await author(tx, actor);
  const { organizationId } = context.scope;
  const assignment = await read(tx, context, id);
  const { membershipId, extraMinutes, revision } = input;
  const recipient = await tx.assignmentRecipient.findFirst({
    where: {
      organizationId,
      assignmentId: id,
      membershipId,
      removedAt: null,
      membership: eligible,
    },
    select: { accommodations: latest },
  });
  if (!recipient) throw denied();
  const previous = timing(
    recipient.accommodations[0],
    assignment.endsAt.toISOString(),
  );
  const deadline = new Date(input.deadline);
  const prior = Date.parse(previous.deadline);
  if (assignment.cancelledAt || assignment.closedAt || prior <= Date.now())
    throw new IdentityError(
      409,
      "WINDOW_CLOSED",
      "This assignment window has closed.",
    );
  if (deadline.getTime() === prior && extraMinutes === previous.extraMinutes)
    return previous;
  if (previous.revision !== revision)
    throw new IdentityError(
      409,
      "STALE_ACCOMMODATION",
      "Timing changed. Reload the assignment before editing.",
    );
  if (deadline.getTime() < prior || extraMinutes < previous.extraMinutes)
    throw new IdentityError(
      409,
      "TIME_REDUCTION",
      "You can only add time or extend a deadline.",
    );
  if (assignment.releaseAt && deadline > assignment.releaseAt)
    throw new IdentityError(
      409,
      "RELEASE_CONFLICT",
      "The deadline cannot follow scheduled result release.",
    );
  const added = extraMinutes - previous.extraMinutes;
  await tx.$executeRaw`UPDATE "ExamAttempt"
    SET "durationEnd"="durationEnd"+${added}*INTERVAL '1 minute',
        "deadline"=LEAST(${deadline},"durationEnd"+${added}*INTERVAL '1 minute')
    WHERE "organizationId"=${organizationId} AND "assignmentId"=${id} AND "membershipId"=${membershipId}
      AND "finishedAt" IS NULL AND "deadline">clock_timestamp() AT TIME ZONE 'UTC'`;
  const updated = await tx.accommodation.create({
    data: {
      assignmentId: id,
      membershipId,
      organizationId,
      deadline,
      extraMinutes,
      revision: revision + 1,
    },
  });
  // Only the last open window controls closure and archiving. Other learners retain their original deadlines.
  await tx.assignment.update({
    where: { id, organizationId },
    data: {
      revision: { increment: 1 },
      ...(deadline > (assignment.extendedUntil ?? assignment.endsAt)
        ? { extendedUntil: deadline }
        : {}),
    },
  });
  await audit(
    tx,
    actor.user.id,
    organizationId,
    "assignment.accommodated",
    updated.id,
  );
  await planMessages(tx, assignment, "timing", [membershipId]);
  return timing(updated, assignment.endsAt.toISOString());
}
export async function detail(
  tx: Tx,
  actor: Actor,
  id: string,
  { after }: Query,
) {
  const context = await author(tx, actor);
  const assignment = present(await read(tx, context, id));
  return rosterPage(tx, context, assignment, {
    ...(after ? { gt: after } : {}),
  });
}
export async function monitor(
  tx: Tx,
  actor: Actor,
  id: string,
  query: z.infer<typeof monitorQuery>,
) {
  const context = await readAuthor(tx, actor);
  if (!canMonitor(context.org.plan)) throw denied();
  const assignment = present(await read(tx, context, id));
  const now = new Date();
  const { counts, page } = await sessionIndex(
    tx,
    context.scope.organizationId,
    id,
    now,
    query,
    size,
  );
  const flags = new Map(page.map((item) => [item.id, item]));
  const data = await rosterPage(
    tx,
    context,
    assignment,
    { in: page.map((item) => item.id) },
    now,
  );
  return monitoringDetail.parse({
    ...data,
    counts,
    items: data.items.map((item) => ({ ...item, ...flags.get(item.id) })),
  });
}
async function rosterPage(
  tx: Tx,
  context: Context,
  assignment: ReturnType<typeof present>,
  membershipId: Prisma.StringFilter,
  now = new Date(),
) {
  const id = assignment.id;
  const rows = await tx.assignmentRecipient.findMany({
    where: {
      organizationId: context.scope.organizationId,
      assignmentId: id,
      removedAt: null,
      membershipId,
    },
    select: {
      cameraAlternative: true,
      accommodations: latest,
      membershipId: true,
      membership: { select: { user } },
    },
    orderBy: { membershipId: "asc" },
    take: size + 1,
  });
  const page = rows.slice(0, size);
  const liveMonitoring = canMonitor(context.org.plan);
  // Only aggregate the most recent attempt for each authorized recipient.
  // Keep answer content, session identifiers and review flags out of the result.
  const attempts = page.length
    ? await tx.$queryRaw<
        {
          membershipId: string;
          number: number;
          startedAt: Date;
          deadline: Date;
          finishedAt: Date | null;
          outcome: string | null;
          lastContactAt: Date | null;
          attention: number;
          gaps: number;
          takeovers: number;
          answered: number;
          total: number;
        }[]
      >`
    SELECT a."lastContactAt", stats.*, a."membershipId", a.number, a."startedAt", a.deadline,
           a."finishedAt", a.outcome, jsonb_array_length(a.sequence) AS total,
           (SELECT count(*)::int FROM jsonb_each(a.answers) AS entry
             WHERE CASE jsonb_typeof(entry.value)
               WHEN 'array' THEN jsonb_array_length(entry.value) > 0
               WHEN 'string' THEN (entry.value #>> '{}') ~ '[^[:space:]]'
               ELSE false END) AS answered
    FROM (
      SELECT DISTINCT ON ("membershipId") id,"lastContactAt","membershipId", number, "startedAt",
        deadline, "finishedAt", outcome, sequence, answers
      FROM "ExamAttempt"
      WHERE "organizationId" = ${context.scope.organizationId}
        AND "assignmentId" = ${id}
        AND (${liveMonitoring} OR "finishedAt" IS NOT NULL)
        AND "membershipId" IN (${Prisma.join(page.map((r) => r.membershipId))})
      ORDER BY "membershipId", number DESC
    ) a
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE kind IN ('blur','hidden','fullscreenExit'))::int AS attention,
        count(*) FILTER (WHERE kind='connectionGap')::int AS gaps,
        count(*) FILTER (WHERE kind='takeover')::int AS takeovers
      FROM "BrowserSignal"
      WHERE "attemptId"=a.id AND "organizationId"=${context.scope.organizationId}
    ) stats`
    : [];
  const snapshots = new Map(
    attempts.map((a) => [
      a.membershipId,
      attemptSnapshot.parse({
        number: a.number,
        startedAt: a.startedAt.toISOString(),
        deadline: a.deadline.toISOString(),
        finishedAt: a.finishedAt?.toISOString() ?? null,
        state: a.outcome ?? (a.deadline <= now ? "finalizing" : "inProgress"),
        answered: a.answered,
        ...(a.lastContactAt
          ? {
              monitoring: {
                lastContactAt: a.lastContactAt.toISOString(),
                attention: a.attention,
                gaps: a.gaps,
                takeovers: a.takeovers,
              },
            }
          : {}),
        total: a.total,
      }),
    ]),
  );
  return {
    assignment,
    observedAt: now.toISOString(),
    liveMonitoring,
    items: page.map((r) => ({
      id: r.membershipId,
      ...(r.cameraAlternative
        ? { cameraAlternative: r.cameraAlternative }
        : {}),
      attempt: snapshots.get(r.membershipId) ?? null,
      ...r.membership.user,
      timing: timing(r.accommodations[0], assignment.endsAt),
    })),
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
  if (action === "close")
    await finalize(
      tx,
      {
        kind: "closed",
        organizationId: context.scope.organizationId,
        assignmentId: id,
        actorId: actor.user.id,
      },
      now,
    );
  await planMessages(tx, changed, action === "cancel" ? "cancelled" : "closed");
  return present(changed);
}
