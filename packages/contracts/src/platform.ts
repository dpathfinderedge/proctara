import { z } from "zod";
import { billingOverview, billingTier } from "./billing.js";

export const platformState = billingOverview.shape.current.shape.state.exclude([
  "expired",
]);
export const directoryPageSize = 20;
export const directoryQuery = z.strictObject({
  q: z
    .string()
    .trim()
    .max(100)
    .regex(/^[^\p{Cc}]*$/u)
    .optional(),
  tier: billingTier.or(z.literal("all")).optional(),
  state: platformState.or(z.literal("all")).optional(),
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
});
export const platformDirectory = z.strictObject({
  items: z.array(summary).max(directoryPageSize),
  total: z.int().nonnegative(),
});
export const platformOrganization = summary.extend({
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
