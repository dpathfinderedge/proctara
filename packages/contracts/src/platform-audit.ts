import { z } from "zod";
import { billingTier } from "./billing.js";
import {
  directoryQuery,
  directoryPageSize,
  paymentSource,
} from "./platform.js";

// Explicitly opt in each operator event. New events need a safe presentation
// and target projection before they can appear in the platform log.
export const auditActivities = {
  settings: ["platform.settings.updated"],
  security: [
    "platform.bootstrap",
    "platform.organization.suspended",
    "platform.organization.emergencySuspended",
    "platform.organization.reactivated",
  ],
  billing: [
    "platform.plan.revised",
    "enterprise.reviewed",
    "enterprise.provisioned",
    "enterprise.limitsAssigned",
    "enterprise.ended",
  ],
  support: [
    "platform.support.viewed",
    "platform.support.attempt.matched",
    "platform.support.attempt.missing",
    "platform.support.export.matched",
    "platform.support.export.missing",
    "platform.support.receipt.matched",
    "platform.support.receipt.missing",
  ],
  access: [
    "platform.overview",
    "platform.organizations.listed",
    "platform.organization.viewed",
    "platform.subscriptions.listed",
    "platform.subscription.viewed",
    "platform.payments.listed",
    "platform.plans.viewed",
    "platform.usage.viewed",
    "platform.audit.viewed",
    "platform.settings.viewed",
  ],
} as const;

export const auditArea = z.enum([
  "security",
  "settings",
  "billing",
  "support",
  "access",
]);
export const platformAuditAction = z.enum([
  ...auditActivities.security,
  ...auditActivities.settings,
  ...auditActivities.billing,
  ...auditActivities.support,
  ...auditActivities.access,
]);

const operatorId = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/);
const date = z.iso
  .date()
  .refine((value) => value >= "1000-01-01")
  .or(z.literal(""));
export const platformAuditQuery = directoryQuery
  .pick({ q: true })
  .extend({
    activity: z
      .union([auditArea, platformAuditAction, z.literal("all")])
      .optional(),
    operator: operatorId.optional(),
    from: date.optional(),
    to: date.optional(),
    before: z.uuid().optional(),
  })
  .refine(({ from, to }) => !from || !to || from <= to, {
    path: ["to"],
    message: "Choose an end date on or after the start date.",
  });

export const platformAuditEntry = z.strictObject({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  action: platformAuditAction,
  actorId: operatorId.nullable(),
  organization: z.strictObject({ id: z.uuid(), name: z.string() }).nullable(),
  targetOperator: operatorId.nullable(),
  revision: z
    .string()
    .regex(/^[1-9]\d{0,18}$/)
    .nullable(),
  source: paymentSource.nullable(),
  tier: billingTier.nullable(),
});
export const platformAuditLog = z.strictObject({
  asOf: z.iso.datetime(),
  items: z.array(platformAuditEntry).max(directoryPageSize),
  next: z.uuid().nullable(),
});
