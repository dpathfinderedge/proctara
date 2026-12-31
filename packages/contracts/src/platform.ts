import { z } from "zod";
import {
  billingOverview,
  billingTier,
  billingPlan,
  enterpriseReview,
} from "./billing.js";

export const platformState = billingOverview.shape.current.shape.state.exclude([
  "expired",
]);
export const directoryPageSize = 20;
export const organizationAccess = z.enum(["active", "suspended", "emergency"]);
const revision = enterpriseReview.shape.revision.refine(
  (value) => value.length < 19 || value <= "9223372036854775807",
);
export const subscriptionHistoryQuery = z.strictObject({
  before: revision.optional(),
});
export const platformSubscriptions = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  access: organizationAccess,
  asOf: z.iso.datetime(),
  current: billingOverview.shape.current,
  usage: billingOverview.shape.usage,
  review: enterpriseReview.nullable(),
  history: z
    .array(
      billingOverview.shape.history.element.extend({
        revision,
        privateTerms: billingPlan.nullable(),
      }),
    )
    .max(10),
  next: revision.nullable(),
});
const impact = z.strictObject({
  members: z.int().nonnegative(),
  attempts: z.int().nonnegative(),
});
export const accessReason = z
  .string()
  .trim()
  .min(5, "Give a reason of at least 5 characters.")
  .max(500)
  .regex(/^[^\p{Cc}]+$/u, "Use one line of text.")
  .refine(
    (s) => Array.from(s).length >= 5,
    "Give a reason of at least 5 characters.",
  );
export const accessDecision = impact
  .extend({
    organizationId: z.uuid(),
    revision: z.int32().nonnegative(),
    access: organizationAccess,
    reason: accessReason,
    confirm: z.literal(true),
    emergencyConfirmed: z.boolean(),
  })
  .refine(
    (input) => input.emergencyConfirmed === (input.access === "emergency"),
    "Confirm the emergency impact.",
  );
export const accessRecord = impact.extend({
  access: organizationAccess,
  revision: z.int32().positive(),
  reason: z.string(),
  createdAt: z.iso.datetime(),
});
export const directoryQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .max(100)
    .regex(/^[^\p{Cc}]*$/u)
    .optional(),
  tier: billingTier.or(z.literal("all")).optional(),
  state: platformState.or(z.literal("all")).optional(),
  access: organizationAccess.or(z.literal("all")).optional(),
  sort: z.enum(["name", "newest"]).optional(),
  page: z
    .string()
    .regex(/^[1-9]\d{0,5}$/)
    .optional(),
});
const summary = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  tier: billingTier,
  state: platformState,
  access: organizationAccess,
});
export const platformDirectory = z.strictObject({
  items: z.array(summary).max(directoryPageSize),
  total: z.int().nonnegative(),
});
export const platformOrganization = summary.extend({
  accessRevision: z.int32().nonnegative(),
  accessHistory: z.array(accessRecord).max(5),
  asOf: z.iso.datetime(),
  timezone: z.string(),
  requireAdminMfa: z.boolean(),
  periodEnd: z.iso.datetime().nullable(),
  limits: billingOverview.shape.current.shape.limits,
  usage: billingOverview.shape.usage.extend({
    admins: z.int().nonnegative(),
    instructors: z.int().nonnegative(),
    learners: z.int().nonnegative(),
    evidenceBytes: billingOverview.shape.usage.shape.storage,
  }),
});
