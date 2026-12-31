import { eligible } from "../identity/cohorts.js";
import type { Tx } from "../identity/tenancy.js";

// Transactional receipts are independent of optional reminders. Recheck
// membership both when the worker claims the receipt and before email delivery.
export async function submissionMessage(
  tx: Pick<Tx, "examAttempt">,
  id: string,
) {
  const attempt = await tx.examAttempt.findFirst({
    where: {
      id,
      finishedAt: { not: null },
      recipient: {
        removedAt: null,
        membership: { ...eligible, organization: { access: "active" } },
      },
    },
    select: {
      id: true,
      number: true,
      assignmentId: true,
      finishedAt: true,
      outcome: true,
      recipient: {
        select: {
          membership: {
            select: {
              user: { select: { id: true, email: true } },
              organization: { select: { timezone: true } },
            },
          },
        },
      },
    },
  });
  if (!attempt?.finishedAt) return;
  const { user, organization } = attempt.recipient.membership;
  const when = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "long",
    timeZone: organization.timezone,
  }).format(attempt.finishedAt);
  const reason =
    attempt.outcome === "manual"
      ? "You submitted your exam."
      : attempt.outcome === "expired"
        ? "Time expired. Your saved answers were submitted automatically."
        : "Your instructor closed the assignment. Your saved answers were submitted automatically.";
  return {
    userId: user.id,
    to: user.email,
    subject: "Exam submission received",
    path: "/workspace/my-assessments/" + attempt.assignmentId,
    text:
      "Exam submission received · Attempt " +
      attempt.number +
      " · " +
      when +
      ". " +
      reason +
      " Receipt " +
      attempt.id +
      ".",
  };
}
