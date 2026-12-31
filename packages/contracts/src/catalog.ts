import { z } from "zod";
import {
  billingPrice,
  billingTier,
  billingCadence,
  enterpriseLimitDecision,
} from "./billing.js";
import { planCapability } from "./identity.js";

export const catalogTier = billingTier.exclude(["custom"]);
const quotas = enterpriseLimitDecision.shape.limits;
export const planTerms = z
  .strictObject({
    capabilities: z
      .array(planCapability)
      .max(planCapability.options.length)
      .refine(
        (values) => new Set(values).size === values.length,
        "Choose each feature only once.",
      ),
    bankImports: z.boolean(),
    limits: quotas,
  })
  .refine(
    (terms) =>
      !terms.capabilities.includes("webcamProctoring") ||
      terms.capabilities.includes("browserProctoring"),
    {
      path: ["capabilities"],
      message: "Webcam evidence requires browser monitoring.",
    },
  );

const count = z.int().nonnegative();
export const planReview = z.strictObject({
  tier: catalogTier,
  proposed: z.boolean(),
  revision: z.string().regex(/^(0|[1-9]\d{0,18})$/),
  terms: planTerms,
  workspaces: count,
  liveAttempts: count,
  prices: z.array(billingPrice).max(2),
});

export const catalogReason = z
  .string()
  .trim()
  .max(300)
  .regex(/^[^\p{Cc}]*$/u, "Use a single line.")
  .refine(
    (value) => [...value].length >= 5,
    "Give a reason in at least 5 characters.",
  );
export const proposedPrice = z.strictObject({
  cadence: billingCadence,
  amountMinor: z
    .string()
    .regex(/^[1-9]\d{0,18}$/)
    .refine((v) => v.length < 19 || v <= "9223372036854775807"),
});
export function canProposePrice(
  plan: Pick<z.infer<typeof planReview>, "tier" | "proposed">,
) {
  return (
    plan.proposed && (plan.tier === "starter" || plan.tier === "professional")
  );
}
export const revisePlan = z.strictObject({
  review: planReview,
  terms: planTerms,
  price: proposedPrice.nullable(),
  reason: catalogReason,
  confirm: z.literal(true),
});
export const catalogQuery = z.strictObject({
  tier: catalogTier.optional(),
  page: z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .optional(),
});
export const catalogPricePageSize = 10;
export const platformPlans = z.strictObject({
  asOf: z.iso.datetime(),
  plans: z.array(planReview).length(4),
  revisions: z
    .array(
      z.strictObject({
        revision: planReview.shape.revision,
        createdAt: z.iso.datetime(),
        reason: catalogReason,
        workspaces: count,
        previous: planTerms,
        revised: planTerms,
        price: billingPrice.nullable(),
      }),
    )
    .max(5),
  prices: z.array(billingPrice).max(catalogPricePageSize),
  priceCount: count,
});
