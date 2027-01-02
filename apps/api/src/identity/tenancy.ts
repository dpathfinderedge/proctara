import { reserveSeat, effectiveOrganization } from "./entitlements.js";
import { requireResolvedOwnership } from "../assessments/ownership.js";
import { createHash, randomBytes } from "node:crypto";
import type { OrgRole, Prisma } from "../generated/prisma/client.js";
import { denied, IdentityError, requireFactor } from "./errors.js";
import { enqueueMail } from "./mail.js";
import type { Environment } from "../config.js";
export type Tx = Prisma.TransactionClient;
export async function principal(tx: Tx, sessionId: string) {
  const session = await tx.session.findFirst({
    where: {
      id: sessionId,
      expiresAt: { gt: new Date() },
      user: { disabled: false, emailVerified: true },
    },
    select: {
      id: true,
      activeOrganizationId: true,
      secondFactorVerified: true,
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          twoFactorEnabled: true,
          optionalNotices: true,
          privilege: { select: { userId: true } },
        },
      },
    },
  });
  if (!session)
    throw new IdentityError(
      401,
      "SIGN_IN_REQUIRED",
      "Sign in with a verified account.",
    );
  return session;
}
export type Actor = Awaited<ReturnType<typeof principal>>;
export function requirePlatform(actor: Actor) {
  if (!actor.user.privilege) throw denied();
  if (!actor.user.twoFactorEnabled || !actor.secondFactorVerified)
    throw requireFactor();
}
export function audit(
  tx: Tx,
  actorId: string,
  organizationId: string | null,
  action: string,
  targetId: string,
) {
  return tx.auditEvent.create({
    data: { actorId, organizationId, action, targetId },
  });
}
export async function workspace(
  tx: Tx,
  actor: Actor,
  organizationId: string | null,
  admin = false,
) {
  if (!organizationId) throw denied();
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR UPDATE`;
  return readWorkspace(tx, actor, organizationId, admin);
}

// A subscription recheck must not serialize the entire organization's writes.
export async function readWorkspace(
  tx: Tx,
  actor: Actor,
  organizationId: string,
  admin = false,
) {
  const member = await tx.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId: actor.user.id } },
    include: { organization: { include: { plan: true } } },
  });
  if (
    !member?.active ||
    member.organization.access !== "active" ||
    (admin && member.role !== "admin")
  )
    throw denied();
  if (
    member.role === "admin" &&
    member.organization.requireAdminMfa &&
    !(actor.user.twoFactorEnabled && actor.secondFactorVerified)
  )
    throw requireFactor();
  return {
    ...member,
    organization: await effectiveOrganization(tx, member.organization),
  };
}
export async function provision(
  tx: Tx,
  actor: Actor,
  name: string,
  registrationKey: string,
) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id=${actor.user.id} FOR UPDATE`;
  let org = await tx.organization.findUnique({
    where: {
      createdBy_registrationKey: { createdBy: actor.user.id, registrationKey },
    },
  });
  if (!org) {
    const defaults = await tx.platformDefaults.findFirstOrThrow({
      orderBy: { revision: "desc" },
      select: {
        defaultDurationMinutes: true,
        defaultAttempts: true,
        defaultShuffle: true,
      },
    });
    org = await tx.organization.create({
      data: {
        ...defaults,
        name,
        registrationKey,
        createdBy: actor.user.id,
        members: { create: { userId: actor.user.id, role: "admin" } },
      },
    });
    await audit(tx, actor.user.id, org.id, "organization.created", org.id);
    await tx.notice.create({
      data: { userId: actor.user.id, message: "Your Free workspace is ready." },
    });
  }
  const member = await workspace(tx, actor, org.id);
  await tx.session.update({
    where: { id: actor.id },
    data: { activeOrganizationId: org.id },
  });
  return { id: org.id, name: org.name, plan: member.organization.planId };
}
export const invitationFields = {
  id: true,
  email: true,
  role: true,
  expiresAt: true,
  closedAt: true,
} as const;
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export async function issueInvitation(
  tx: Tx,
  env: Environment,
  actor: Actor,
  email: string,
  role: OrgRole,
  previousId?: string,
) {
  const member = await workspace(tx, actor, actor.activeOrganizationId, true);
  const organizationId = member.organizationId;
  const sent = await tx.auditEvent.count({
    where: {
      actorId: actor.user.id,
      organizationId,
      action: "invitation.sent",
      createdAt: { gte: new Date(Date.now() - 900000) },
    },
  });
  if (sent >= 30)
    throw new IdentityError(429, "TOO_MANY_INVITATIONS", "Try again later.");
  const open = await tx.invitation.findFirst({
    where: { organizationId, email, closedAt: null },
  });
  if (previousId && open?.id !== previousId) throw denied();
  if (open && !previousId && open.expiresAt > new Date())
    throw new IdentityError(
      409,
      "INVITATION_PENDING",
      "A pending invitation already exists.",
    );
  if (open)
    await tx.invitation.update({
      where: { id: open.id },
      data: { closedAt: new Date() },
    });
  const token = randomBytes(32).toString("base64url");
  const invitation = await tx.invitation.create({
    data: {
      organizationId,
      email,
      role,
      digest: digest(token),
      expiresAt: new Date(Date.now() + 7 * 86400000),
    },
    select: invitationFields,
  });
  await enqueueMail(tx, env.AUTH_SECRET, {
    invitationId: invitation.id,
    to: email,
    subject: "Invitation to " + member.organization.name,
    text:
      "Sign in with this address to join " +
      member.organization.name +
      ". This invitation expires in seven days.\n\n" +
      env.WEB_ORIGIN +
      "/join#" +
      token,
  });
  await audit(
    tx,
    actor.user.id,
    organizationId,
    "invitation.sent",
    invitation.id,
  );
  return invitation;
}
export async function acceptInvitation(tx: Tx, actor: Actor, token: string) {
  const invalid = () =>
    new IdentityError(
      409,
      "INVITATION_UNAVAILABLE",
      "This invitation is unavailable for this account.",
    );
  const candidate = await tx.invitation.findUnique({
    where: { digest: digest(token) },
    select: { organizationId: true },
  });
  if (!candidate) throw invalid();
  const { organizationId } = candidate;
  const [available] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "Organization" WHERE id=${organizationId} AND access='active' FOR UPDATE`;
  if (!available) throw invalid();
  const invite = await tx.invitation.findUnique({
    where: { digest: digest(token) },
  });
  if (
    !invite ||
    invite.email !== actor.user.email ||
    invite.closedAt ||
    invite.expiresAt <= new Date()
  )
    throw invalid();
  const existing = await tx.membership.findUnique({
    where: { organizationId_userId: { organizationId, userId: actor.user.id } },
  });
  if (existing && !existing.active && !existing.removedAt) throw denied();
  if (!existing || existing.removedAt) {
    const org = await tx.organization.findUniqueOrThrow({
      where: { id: organizationId },
      include: { plan: true },
    });
    const { plan } = await effectiveOrganization(tx, org);
    await reserveSeat(tx, organizationId, plan.memberLimit);
    if (existing) {
      await tx.membership.update({
        where: { id: existing.id },
        data: { active: true, removedAt: null, role: invite.role },
      });
    } else {
      await tx.membership.create({
        data: { organizationId, userId: actor.user.id, role: invite.role },
      });
    }
  }
  await tx.invitation.update({
    where: { id: invite.id },
    data: { closedAt: new Date() },
  });
  await tx.session.update({
    where: { id: actor.id },
    data: { activeOrganizationId: organizationId },
  });
  await audit(
    tx,
    actor.user.id,
    organizationId,
    "invitation.accepted",
    invite.id,
  );
  await tx.notice.create({
    data: {
      userId: actor.user.id,
      message: "Your organization invitation was accepted.",
    },
  });
  return { organizationId };
}
export async function changeMember(
  tx: Tx,
  actor: Actor,
  id: string,
  change: { role?: OrgRole | undefined; active?: boolean | undefined },
) {
  const admin = await workspace(tx, actor, actor.activeOrganizationId, true);
  const organizationId = admin.organizationId;
  const target = await tx.membership.findFirst({
    where: { organizationId, id },
  });
  if (!target) throw denied();
  if (target.removedAt)
    throw new IdentityError(
      409,
      "MEMBER_REMOVED",
      "Send a new invitation to restore this membership.",
    );
  if (
    target.active &&
    target.role === "admin" &&
    (change.active === false || (change.role && change.role !== "admin")) &&
    (await tx.membership.count({
      where: { organizationId, role: "admin", active: true },
    })) <= 1
  )
    throw new IdentityError(
      409,
      "LAST_ADMIN",
      "Keep at least one active administrator.",
    );
  if (
    target.role === "instructor" &&
    change.role &&
    change.role !== target.role
  )
    await requireResolvedOwnership(tx, organizationId, id);
  if (!target.active && change.active)
    await reserveSeat(tx, organizationId, admin.organization.plan.memberLimit);
  const updated = await tx.membership.update({
    where: { id },
    data: {
      role: change.role ?? target.role,
      active: change.active ?? target.active,
    },
    select: { id: true, active: true, role: true },
  });
  await audit(tx, actor.user.id, organizationId, "membership.updated", id);
  return updated;
}
