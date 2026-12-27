import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import {
  exportInput,
  exportStatus,
  exportList,
  exportDownload,
  type exportRequest,
  type exportSource,
} from "@proctara/contracts";
import type { ReportExport } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import {
  audit,
  readWorkspace,
  type Actor,
  type Tx,
} from "../identity/tenancy.js";
import { canMonitor } from "../identity/entitlements.js";
import { IdentityError, denied } from "../identity/errors.js";
import { reportScope } from "../assignments/performance.js";
import { storage } from "../files/storage.js";

export type Input = z.infer<typeof exportInput>;
type Source = z.infer<typeof exportSource>;
const lifetime = 60 * 60 * 1000;

async function scope(tx: Tx, actor: Actor, source: Source) {
  if (!actor.activeOrganizationId) throw denied();
  const member = await readWorkspace(
    tx,
    actor,
    actor.activeOrganizationId,
    source === "audit",
  );
  if (member.removedAt || !["admin", "instructor"].includes(member.role))
    throw denied();
  return member;
}

function status(row: ReportExport) {
  const input = exportInput.parse(row.input);
  const label =
    input.source === "audit"
      ? "Audit log"
      : "Results by " + input.filters.group;
  return exportStatus.parse({
    id: row.id,
    source: input.source,
    format: input.format,
    label,
    state: row.state,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    issue: row.issue,
  });
}

export async function listExports(tx: Tx, actor: Actor, source: Source) {
  const m = await scope(tx, actor, source);
  const enabled = m.organization.plan.capabilities.includes("reportExports");
  const rows = enabled
    ? await tx.reportExport.findMany({
        where: {
          organizationId: m.organizationId,
          membershipId: m.id,
          role: m.role,
          sessionId: actor.id,
          expiresAt: { gt: new Date() },
          input: { path: ["source"], equals: source },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 10,
      })
    : [];
  return exportList.parse({ enabled, items: rows.map(status) });
}

function requirePlan(capabilities: string[]) {
  if (!capabilities.includes("reportExports"))
    throw new IdentityError(
      403,
      "PLAN_RESTRICTED",
      "Report exports are unavailable on this plan.",
    );
}

// Order short grants with plan and membership changes. Never hold this
// lock while rendering a report or uploading it to storage.
export async function lockExportWorkspace(
  tx: Tx,
  organizationId: string | null,
) {
  if (!organizationId) throw denied();
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR SHARE`;
}

export async function requestExport(
  tx: Tx,
  actor: Actor,
  body: z.infer<typeof exportRequest>,
  env: Environment,
) {
  const { requestKey, input } = body;
  await lockExportWorkspace(tx, actor.activeOrganizationId);
  // Sessions share the same backlog. Read permissions and term deadlines
  // after any wait for the previous request, including on a key replay.
  await tx.$queryRaw`SELECT id FROM "Membership" WHERE "organizationId"=${actor.activeOrganizationId}
    AND "userId"=${actor.user.id} FOR NO KEY UPDATE`;
  const m = await scope(tx, actor, input.source);
  requirePlan(m.organization.plan.capabilities);
  if (input.source === "performance")
    await reportScope(tx, actor, input.filters);
  const membershipId = m.id;
  const prior = await tx.reportExport.findUnique({
    where: { membershipId_requestKey: { membershipId, requestKey } },
  });
  if (prior) {
    if (
      prior.sessionId !== actor.id ||
      prior.role !== m.role ||
      prior.expiresAt <= new Date() ||
      !isDeepStrictEqual(prior.input, input)
    )
      throw denied();
    return status(prior);
  }
  const pending = await tx.reportExport.count({
    where: {
      membershipId,
      state: { in: ["queued", "processing"] },
      expiresAt: { gt: new Date() },
    },
  });
  if (pending >= 3)
    throw new IdentityError(
      429,
      "EXPORT_BUSY",
      "Wait for one of your current reports to finish.",
    );
  storage(env).close();
  const row = await tx.reportExport.create({
    data: {
      organizationId: m.organizationId,
      membershipId,
      sessionId: actor.id,
      role: m.role,
      requestKey,
      input,
      expiresAt: new Date(Date.now() + lifetime),
    },
  });
  await audit(tx, actor.user.id, m.organizationId, "export.requested", row.id);
  return status(row);
}

export async function authorizeExport(tx: Tx, actor: Actor, row: ReportExport) {
  if (
    row.sessionId !== actor.id ||
    row.organizationId !== actor.activeOrganizationId ||
    row.expiresAt <= new Date()
  )
    throw denied();
  const input = exportInput.parse(row.input);
  const member = await scope(tx, actor, input.source);
  if (member.id !== row.membershipId || member.role !== row.role)
    throw denied();
  requirePlan(member.organization.plan.capabilities);
  if (row.monitor && !canMonitor(member.organization.plan)) throw denied();
  if (input.source === "performance")
    await reportScope(tx, actor, input.filters);
  return input;
}

export function objectKey(row: ReportExport, attempt = row.attempts) {
  const { format, source } = exportInput.parse(row.input);
  return (
    "reports/" +
    row.organizationId +
    "/" +
    row.id +
    "/" +
    attempt +
    "/proctara-" +
    source +
    "." +
    format
  );
}

export async function downloadExport(
  tx: Tx,
  actor: Actor,
  id: string,
  env: Environment,
) {
  if (!actor.activeOrganizationId) throw denied();
  await lockExportWorkspace(tx, actor.activeOrganizationId);
  const row = await tx.reportExport.findFirst({
    where: {
      id,
      sessionId: actor.id,
      organizationId: actor.activeOrganizationId,
      state: "ready",
    },
  });
  if (!row) throw denied();
  await authorizeExport(tx, actor, row);
  const expiresIn = Math.min(
    60,
    Math.floor((+row.expiresAt - Date.now()) / 1000),
  );
  if (expiresIn < 1) throw denied();
  const store = storage(env);
  try {
    const url = await store.download(objectKey(row), expiresIn, true);
    await audit(
      tx,
      actor.user.id,
      row.organizationId,
      "export.downloadGranted",
      row.id,
    );
    return exportDownload.parse({ url, expiresIn });
  } finally {
    store.close();
  }
}
