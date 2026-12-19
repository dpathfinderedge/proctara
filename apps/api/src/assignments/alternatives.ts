import type { z } from "zod";
import type { decideAlternative } from "@proctara/contracts";
import { author } from "../assessments/drafts.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { learnerScope } from "./learner.js";
import { latest, timing } from "./service.js";

export async function cameraRequest(
  tx: Tx,
  actor: Actor,
  id: string,
  expectedUserId: string,
) {
  if (expectedUserId !== actor.user.id) throw denied();
  const { organizationId, membershipId } = await learnerScope(tx, actor);
  return transition(tx, actor, id, organizationId, membershipId, "requested");
}
export async function cameraDecision(
  tx: Tx,
  actor: Actor,
  id: string,
  input: z.infer<typeof decideAlternative>,
) {
  const { scope } = await author(tx, actor);
  return transition(
    tx,
    actor,
    id,
    scope.organizationId,
    input.membershipId,
    input.decision,
    scope.ownerId,
  );
}

// Both scopes hold the organization lock shared with exam admission.
async function transition(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
  organizationId: string,
  membershipId: string,
  status: "requested" | "approved" | "declined",
  ownerId?: string,
) {
  const where = {
    organizationId,
    assignmentId,
    membershipId,
    removedAt: null,
    assignment: {
      security: "webcam",
      ...(ownerId ? { version: { draft: { ownerId, organizationId } } } : {}),
    },
  };
  const row = await tx.assignmentRecipient.findFirst({
    where,
    select: {
      cameraAlternative: true,
      accommodations: latest,
      attempts: { take: 1, select: { id: true } },
      membership: { select: { userId: true } },
      assignment: {
        select: {
          closedAt: true,
          cancelledAt: true,
          endsAt: true,
          version: {
            select: {
              draft: { select: { owner: { select: { userId: true } } } },
            },
          },
        },
      },
    },
  });
  if (!row) throw denied();
  if (row.cameraAlternative === status) return { status };
  const { assignment } = row;
  const before = status === "requested" ? null : "requested";
  if (
    row.cameraAlternative !== before ||
    row.attempts.length ||
    assignment.closedAt ||
    assignment.cancelledAt ||
    Date.parse(
      timing(row.accommodations[0], assignment.endsAt.toISOString()).deadline,
    ) <= Date.now()
  )
    throw new IdentityError(
      409,
      "ALTERNATIVE_UNAVAILABLE",
      "This request can no longer be changed. Refresh to see the current status.",
    );
  const result = await tx.assignmentRecipient.updateMany({
    where: { ...where, cameraAlternative: before },
    data: { cameraAlternative: status },
  });
  if (!result.count) throw denied();
  await audit(
    tx,
    actor.user.id,
    organizationId,
    "camera.alternative." + status,
    assignmentId + "/" + membershipId,
  );
  await tx.notice.create({
    data: {
      userId:
        status === "requested"
          ? assignment.version.draft.owner.userId
          : row.membership.userId,
      message:
        status === "requested"
          ? "A learner requested a browser-only alternative. Review the assignment roster."
          : "Your browser-only request was " +
            status +
            ". Open My assessments to review your instructions.",
    },
  });
  return { status };
}
