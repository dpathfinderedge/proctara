import { z } from "zod";
export const orgRole = z.enum(["admin", "instructor", "learner"]);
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
  capabilities: z.array(planCapability),
  requireAdminMfa: z.boolean(),
  memberCount: z.number().nullable(),
  memberLimit: z.number().nullable(),
});
