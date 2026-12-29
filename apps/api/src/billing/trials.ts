import {
  professionalTrial,
  startTrialRequest,
  trialActivation,
} from "@proctara/contracts";
import { denied, IdentityError } from "../identity/errors.js";
import { audit, workspace, type Actor, type Tx } from "../identity/tenancy.js";

const offer = professionalTrial.parse({ tier: "professional", days: 14 });

export async function trialOffer(tx: Tx, organizationId: string) {
  // A baseline only tells us which plan was in use when tracking began.
  // A second change means this workspace has already left its original Free term.
  const history = await tx.subscriptionChange.findMany({
    where: { organizationId },
    select: { baseline: true, planId: true, state: true },
    orderBy: { id: "asc" },
    take: 2,
  });
  const first = history[0];
  return history.length === 1 &&
    first &&
    !first.baseline &&
    first.planId === "free" &&
    first.state === null
    ? offer
    : null;
}

export async function startTrial(tx: Tx, actor: Actor, input: unknown) {
  startTrialRequest.parse(input);
  const member = await workspace(tx, actor, actor.activeOrganizationId, true);
  if (member.removedAt) throw denied();
  const { organizationId, organization } = member;
  // Replaying the same command after a lost response never moves the deadline.
  if (
    organization.subscriptionState === "trial" &&
    organization.plan.tier === offer.tier &&
    organization.periodEnd
  )
    return trialActivation.parse({
      ...offer,
      periodEnd: organization.periodEnd.toISOString(),
    });

  const unavailable = () =>
    new IdentityError(
      409,
      "TRIAL_UNAVAILABLE",
      "This workspace is no longer eligible for the trial. Refresh Billing to see its current plan.",
    );
  if (
    organization.planId !== "free" ||
    organization.subscriptionState !== null ||
    !(await trialOffer(tx, organizationId))
  )
    throw unavailable();

  // Serialize publication changes with this offer before the history trigger fires.
  await tx.$queryRaw`SELECT id FROM "Plan" WHERE tier='professional' FOR SHARE`;
  const plan = await tx.plan.findUnique({
    where: { tier: offer.tier },
    select: { id: true, proposed: true },
  });
  if (!plan || plan.proposed) throw unavailable();
  const periodEnd = new Date(Date.now() + offer.days * 86400000);
  await tx.organization.update({
    where: { id: organizationId },
    data: {
      planId: plan.id,
      subscriptionState: "trial",
      periodEnd,
      priceId: null,
    },
  });
  const change = await tx.subscriptionChange.findFirstOrThrow({
    where: { organizationId },
    orderBy: { id: "desc" },
    select: { id: true, state: true },
  });
  if (change.state !== "trial") throw Error("Trial history missing");
  await tx.subscriptionDispatch.create({ data: { changeId: change.id } });
  await audit(
    tx,
    actor.user.id,
    organizationId,
    "subscription.trialStarted",
    String(change.id),
  );
  return trialActivation.parse({
    ...offer,
    periodEnd: periodEnd.toISOString(),
  });
}
