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
export function formatBillingAmount(
  price: Pick<
    z.infer<typeof billingPrice>,
    "currency" | "minorDigits" | "amountMinor"
  >,
) {
  // Preserve the exact amount even when the minor-unit value exceeds JS safe integer precision.
  const amount = price.amountMinor.padStart(price.minorDigits + 1, "0");
  const offset = amount.length - price.minorDigits;
  const whole = BigInt(amount.slice(0, offset)).toLocaleString("en");
  return (
    price.currency +
    " " +
    whole +
    (price.minorDigits ? "." + amount.slice(offset) : "")
  );
}

export const paymentSummary = z.strictObject({
  receiptId: z.uuid(),
  tier: billingTier.exclude(["free"]),
  price: billingPrice,
  paidAt: z.iso.datetime(),
  periodStart: z.iso.datetime(),
  periodEnd: z.iso.datetime(),
});
export const paymentPage = z.strictObject({
  items: z.array(paymentSummary).max(10),
  next: z.uuid().nullable(),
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
export const enterpriseReview = z.strictObject({
  organizationId: z.uuid(),
  name: z.string(),
  revision: z.string().regex(/^[1-9]\d{0,18}$/),
  current: billingPlan,
  destination: billingPlan.nullable(),
});
export const enterpriseDecision = enterpriseReview.extend({
  destination: billingPlan,
  confirm: z.literal(true),
});
const quota = z.int32().nonnegative().nullable();
export const enterpriseLimitDecision = z.strictObject({
  review: enterpriseReview,
  confirm: z.literal(true),
  limits: z.strictObject({
    members: z.int32().positive().nullable(),
    concurrentAttempts: quota,
    assessments: quota,
    questions: quota,
    cohorts: quota,
    storage: z
      .string()
      .regex(/^(0|[1-9]\d{0,18})$/)
      .refine((s) => s.length < 19 || s <= "9223372036854775807")
      .nullable(),
  }),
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

export const publicInquiry = z.strictObject({
  email: z.email().max(254),
  interest: z.enum(["demo", "pricing", "enterprise"]),
  learners: z.enum(["1–50", "51–200", "201–1000", "1000+"]),
});
export const inquiryReceipt = z.strictObject({
  queued: z.literal(true),
  preview: z.boolean(),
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
