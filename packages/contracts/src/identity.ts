import { z } from "zod";
export const orgRole = z.enum(["admin", "instructor", "learner"]);
const total = z.int().nonnegative();
export const platformOverview = z.strictObject({
  name: z.literal("Platform administration"),
  asOf: z.iso.datetime(),
  organizations: total,
  free: total,
  trials: total,
  active: total,
  cancelling: total,
  pastDue: total,
  manual: total,
  payments: total,
  exams: total,
  overdue: total,
  mailRetries: total,
});
export const organizationInput = z.strictObject({
  name: z.string().trim().min(2).max(100),
  registrationKey: z.uuid(),
});
export const invitationInput = z.strictObject({
  email: z
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  role: orgRole,
});
export const membershipInput = z
  .strictObject({ role: orgRole.optional(), active: z.boolean().optional() })
  .refine((v) => Object.keys(v).length > 0);
export const memberQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  role: orgRole.optional(),
  status: z.enum(["active", "suspended", "removed"]).optional(),
  after: z.uuid().optional(),
});
export const memberResponse = z.object({
  id: z.uuid(),
  role: orgRole,
  active: z.boolean(),
  removedAt: z.string().nullable(),
  createdAt: z.string(),
  user: z.object({ name: z.string(), email: z.email() }),
});
export const memberListResponse = z.object({
  items: z.array(memberResponse),
  next: z.string().nullable(),
  total: z.number().int(),
  roles: z.object({
    admin: z.number(),
    instructor: z.number(),
    learner: z.number(),
  }),
});
export const memberDetailResponse = z.object({
  member: memberResponse,
  activity: z.array(
    z.object({ id: z.string(), action: z.string(), createdAt: z.string() }),
  ),
});
export const meResponse = z.object({
  id: z.string(),
  name: z.string(),
  email: z.email(),
  twoFactorEnabled: z.boolean(),
  secondFactorVerified: z.boolean(),
  optionalNotices: z.boolean(),
  activeOrganizationId: z.string().nullable(),
  platform: z.boolean(),
  nextMembership: z.string().nullable(),
  memberships: z.array(
    z.object({ id: z.string(), name: z.string(), role: orgRole }),
  ),
});
export const planCapability = z.enum([
  "cohortManagement",
  "browserProctoring",
  "webcamProctoring",
  "reportExports",
]);
export const workspaceResponse = z.object({
  id: z.string(),
  name: z.string(),
  role: orgRole,
  plan: z.string().nullable(),
  trial: z.literal(true).optional(),
  capabilities: z.array(planCapability),
  requireAdminMfa: z.boolean(),
  memberCount: z.number().nullable(),
  memberLimit: z.number().nullable(),
});

export const noticeQuery = z.strictObject({
  after: z.uuid().optional(),
  unread: z.literal("true").optional(),
});
export const noticeCount = z.strictObject({
  userId: z.string(),
  unread: z.int().nonnegative(),
});
export const noticePage = noticeCount.extend({
  next: z.uuid().nullable(),
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      message: z.string(),
      target: z.literal("billing").optional(),
      createdAt: z.iso.datetime(),
      readAt: z.iso.datetime().nullable(),
    }),
  ),
});
