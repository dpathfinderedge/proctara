import { enterpriseContact, enterpriseInquiry } from "@proctara/contracts";
import type { Environment } from "../config.js";
import { denied, IdentityError } from "../identity/errors.js";
import { enqueueMail } from "../identity/mail.js";
import { audit, workspace, type Actor, type Tx } from "../identity/tenancy.js";
import { salesDestination, type SalesSettings } from "./sales-destination.js";

const cooldown = 24 * 60 * 60 * 1000;

async function contact(
  tx: Tx,
  organizationId: string,
  email: string,
  preview: boolean,
) {
  const latest = await tx.enterpriseInquiry.findFirst({
    where: { organizationId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { state: true, createdAt: true },
  });
  return enterpriseContact.parse({
    preview,
    email,
    canRequest:
      !latest ||
      latest.state === "failed" ||
      (latest.state !== "queued" &&
        Date.now() - latest.createdAt.getTime() >= cooldown),
    latest: latest && {
      state: latest.state,
      createdAt: latest.createdAt.toISOString(),
    },
  });
}

// Called by the admin-only billing read after membership and MFA checks.
export async function contactOverview(
  tx: Tx,
  actor: Actor,
  env: SalesSettings,
) {
  const target = await salesDestination(tx, env);
  return target && actor.activeOrganizationId
    ? contact(tx, actor.activeOrganizationId, actor.user.email, target.preview)
    : null;
}

export async function requestInquiry(
  tx: Tx,
  actor: Actor,
  env: Environment,
  input: unknown,
) {
  const request = enterpriseInquiry.parse(input);
  // Serialize submissions across admins, including simultaneous fresh keys.
  const member = await workspace(tx, actor, actor.activeOrganizationId, true);
  if (member.removedAt) throw denied();
  const { organizationId } = member;
  const target = await salesDestination(tx, env);
  if (!target) throw denied();
  if (
    request.preview !== target.preview ||
    request.expectedEmail !== actor.user.email
  )
    throw new IdentityError(
      409,
      "CONTACT_CHANGED",
      "Refresh billing and confirm the contact details again.",
    );
  const current = await contact(
    tx,
    organizationId,
    actor.user.email,
    target.preview,
  );
  const { requestKey } = request;
  const existing = await tx.enterpriseInquiry.findUnique({
    where: { organizationId_requestKey: { organizationId, requestKey } },
    select: { memberId: true },
  });
  if (existing) {
    if (existing.memberId !== member.id) throw denied();
    return current;
  }
  if (!current.canRequest)
    throw new IdentityError(
      409,
      "INQUIRY_EXISTS",
      "This workspace already has a recent Enterprise request. Refresh billing for its status.",
    );
  const delivery = await enqueueMail(tx, env.AUTH_SECRET, {
    to: target.to,
    subject: "Proctara Enterprise inquiry",
    text:
      "A workspace administrator requested a conversation about Enterprise. Reply to " +
      actor.user.email +
      ".",
    sales: { email: actor.user.email, preview: target.preview },
  });
  const inquiry = await tx.enterpriseInquiry.create({
    data: {
      organizationId,
      requestKey,
      memberId: member.id,
      deliveryId: delivery.id,
    },
    select: { id: true },
  });
  await audit(
    tx,
    actor.user.id,
    organizationId,
    "enterprise.requested",
    inquiry.id,
  );
  return contact(tx, organizationId, actor.user.email, target.preview);
}
