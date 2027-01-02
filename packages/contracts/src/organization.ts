import { z } from "zod";
export const listQuery = z.strictObject({
  q: z.string().trim().max(100).optional(),
  after: z.uuid().optional(),
});
export const cohortQuery = listQuery.extend({
  archived: z.enum(["true", "false"]).default("false"),
});
export const cohortInput = z.strictObject({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(1000).default(""),
});
export const cohortChange = z
  .strictObject({
    name: z.string().trim().min(2).max(100).optional(),
    description: z.string().trim().max(1000).optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0);
export const rosterInput = z.strictObject({
  membershipIds: z.array(z.uuid()).min(1).max(100),
});
export const cohortRow = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  archivedAt: z.string().nullable(),
  createdAt: z.string(),
  memberCount: z.number(),
});
export const cohortPage = z.object({
  items: z.array(cohortRow),
  next: z.string().nullable(),
});
export const learnerRow = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.email(),
});
export const learnerPage = z.object({
  items: z.array(learnerRow),
  next: z.string().nullable(),
});
export const organizationSettings = z.strictObject({
  name: z.string().trim().min(2).max(100),
  contactEmail: z.union([z.email().max(254), z.literal("")]),
  description: z.string().trim().max(1000),
  timezone: z
    .string()
    .max(100)
    .refine((v) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }, "Choose a valid IANA timezone"),
  dateFormat: z.enum(["iso", "day-first", "month-first"]),
  defaultDurationMinutes: z.coerce.number().int().min(1).max(1440),
  defaultAttempts: z.coerce.number().int().min(1).max(20),
  defaultShuffle: z.boolean(),
  defaultReleasePolicy: z.enum(["manual", "immediate", "scheduled"]),
  cohortNotices: z.boolean(),
});
export const workspaceDefaults = organizationSettings
  .pick({ defaultShuffle: true })
  .extend({
    defaultDurationMinutes: z.int().min(1).max(1440),
    defaultAttempts: z.int().min(1).max(20),
  });
const revisionNumber = z.int32().positive();
const defaultsSnapshot = workspaceDefaults.extend({
  revision: revisionNumber,
  createdAt: z.iso.datetime(),
});
export const platformSettings = z.strictObject({
  current: defaultsSnapshot,
  previous: z.array(defaultsSnapshot).max(4),
});
export const defaultsDecision = z.strictObject({
  revision: revisionNumber,
  defaults: workspaceDefaults,
  confirm: z.literal(true),
});

export const auditQuery = listQuery
  .extend({
    action: z.string().max(100).optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, "Invalid date range");
export const auditPage = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      action: z.string(),
      targetId: z.string(),
      createdAt: z.string(),
      actor: z.string(),
      outcome: z.literal("success"),
    }),
  ),
  next: z.string().nullable(),
});
const activityCount = z.int().nonnegative();
const activityAssignment = {
  title: z.string(),
  versionNumber: z.int().positive(),
  security: z.enum(["standard", "browser", "webcam"]).nullable(),
};
const activityBase = z.strictObject({
  timezone: z.string(),
  schedule: z
    .array(
      z.strictObject({
        id: z.uuid(),
        ...activityAssignment,
        state: z.enum(["running", "open", "upcoming"]),
        startsAt: z.iso.datetime(),
        deadline: z.iso.datetime(),
      }),
    )
    .max(6),
  recent: z
    .array(
      z.strictObject({
        ...activityAssignment,
        number: z.int().positive(),
        score: z.string().regex(/^\d+\.\d{2}$/),
        at: z.iso.datetime(),
      }),
    )
    .max(4),
});
export const activityResponse = z.union([
  activityBase.extend({ role: z.literal("learner"), submitted: activityCount }),
  activityBase.extend({
    role: z.enum(["admin", "instructor"]),
    assessments: activityCount,
    learners: activityCount,
    instructors: activityCount.nullable(),
    eligible: activityCount,
    completed: activityCount,
    passed: activityCount,
    assessed: activityCount,
    pending: activityCount,
    average: z.number().nullable(),
    monitor: z.boolean(),
  }),
]);
export const dashboardResponse = z.object({
  storageUsedBytes: z.number(),
  storageLimitBytes: z.number().nullable(),
  activeMembers: z.number(),
  pendingInvitations: z.number(),
  activeCohorts: z.number(),
  cohortLimit: z.number().nullable(),
});
