import type { z } from "zod";
import type { browserReport } from "@proctara/contracts";
import type { Actor, Tx } from "../identity/tenancy.js";
import { denied } from "../identity/errors.js";
import { learnerScope } from "./learner.js";

// The caller holds the attempt lock. A noisy tab must not flood the
// review record or delay saving an answer with repeated event writes.
export async function recordSignal(
  tx: Tx,
  organizationId: string,
  attemptId: string,
  kind: z.infer<typeof browserReport>["kind"] | "connectionGap" | "takeover",
) {
  const now = new Date();
  const recent = await tx.browserSignal.findFirst({
    where: {
      organizationId,
      attemptId,
      kind,
      recordedAt: { gt: new Date(+now - 5000) },
    },
    select: { id: true },
  });
  if (recent) return { recorded: false };
  await tx.browserSignal.create({
    data: { organizationId, attemptId, kind, recordedAt: now },
  });
  return { recorded: true };
}

export async function reportBrowser(
  tx: Tx,
  actor: Actor,
  assignmentId: string,
  input: z.infer<typeof browserReport>,
) {
  if (actor.user.id !== input.expectedUserId) throw denied();
  const { organizationId, membershipId } = await learnerScope(tx, actor);
  await tx.$queryRaw`SELECT id FROM "ExamAttempt" WHERE id=${input.attemptId}
    AND "organizationId"=${organizationId} AND "membershipId"=${membershipId}
    AND "assignmentId"=${assignmentId} FOR UPDATE`;
  const attempt = await tx.examAttempt.findFirst({
    where: {
      id: input.attemptId,
      organizationId,
      membershipId,
      assignmentId,
      ...(input.kind === "cameraInterrupted" ? { evidenceEnabled: true } : {}),
      clientId: input.clientId,
      sessionId: actor.id,
      finishedAt: null,
      deadline: { gt: new Date() },
      recipient: {
        removedAt: null,
        assignment: {
          security:
            input.kind === "cameraInterrupted"
              ? "webcam"
              : { in: ["browser", "webcam"] },
          closedAt: null,
          cancelledAt: null,
          ...(input.kind === "cameraInterrupted"
            ? {}
            : {
                browserControls: {
                  has: input.kind === "fullscreenExit" ? "fullscreen" : "focus",
                },
              }),
        },
      },
    },
    select: { id: true },
  });
  if (!attempt) throw denied();
  return recordSignal(tx, organizationId, attempt.id, input.kind);
}
