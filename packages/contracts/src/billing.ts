import { z } from "zod";
import { planCapability } from "./identity.js";

export const billingTier = z.enum([
  "free",
  "starter",
  "professional",
  "enterprise",
  "custom",
]);
export const billingCadence = z.enum(["monthly", "annual"]);
const count = z.int().nonnegative();
const bytes = z.string().regex(/^\d+$/);
export const billingPrice = z.strictObject({
  cadence: billingCadence,
  currency: z.string().regex(/^[A-Z]{3}$/),
  amountMinor: z.string().regex(/^[1-9]\d*$/),
  minorDigits: z.int().min(0).max(3),
  effectiveAt: z.iso.datetime(),
});
export const billingPlan = z.strictObject({
  tier: billingTier,
  proposed: z.boolean(),
  capabilities: z.array(planCapability),
  bankImports: z.boolean(),
  limits: z
    .strictObject({
      members: count.nullable(),
      concurrentAttempts: count.nullable(),
      assessments: count.nullable(),
      questions: count.nullable(),
      cohorts: count.nullable(),
      storage: bytes.nullable(),
    })
    .nullable(),
});
const terms = z.strictObject({
  state: z.enum([
    "free",
    "manual",
    "trial",
    "active",
    "pastDue",
    "cancelling",
    "expired",
  ]),
  periodEnd: z.iso.datetime().nullable(),
  price: billingPrice.nullable(),
});
export const professionalTrial = z.strictObject({
  tier: z.literal("professional"),
  days: z.literal(14),
});
export const startTrialRequest = professionalTrial.extend({
  confirm: z.literal(true),
});
export const trialActivation = professionalTrial.extend({
  periodEnd: z.iso.datetime(),
});

export const enterpriseInquiry = z.strictObject({
  requestKey: z.uuid(),
  preview: z.boolean(),
  expectedEmail: z.email(),
  shareEmail: z.literal(true),
});
export const enterpriseContact = z.strictObject({
  preview: z.boolean(),
  email: z.email(),
  canRequest: z.boolean(),
  latest: z
    .strictObject({
      state: z.enum(["queued", "accepted", "failed"]),
      createdAt: z.iso.datetime(),
    })
    .nullable(),
});

export const billingOverview = z.strictObject({
  trialOffer: professionalTrial.nullable(),
  enterpriseContact: enterpriseContact.nullable(),
  current: billingPlan.extend(terms.shape),
  usage: z.strictObject({
    members: count,
    concurrentAttempts: count,
    assessments: count,
    questions: count,
    cohorts: count,
    storage: bytes,
  }),
  catalog: z
    .array(billingPlan.extend({ prices: z.array(billingPrice).max(2) }))
    .max(4),
  history: z
    .array(
      terms.extend({
        tier: billingTier,
        recordedAt: z.iso.datetime(),
        baseline: z.boolean(),
      }),
    )
    .max(10),
  affectedAssignments: z
    .array(
      z.strictObject({
        id: z.uuid(),
        security: z.enum(["browser", "webcam"]),
        startsAt: z.iso.datetime(),
        endsAt: z.iso.datetime(),
      }),
    )
    .max(5),
  moreAffected: z.boolean(),
  asOf: z.iso.datetime(),
});
