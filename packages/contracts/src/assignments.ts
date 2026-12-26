import { z } from "zod";
import { learnerRow } from "./organization.js";
const instant = z.iso.datetime();
const ids = z
  .array(z.uuid())
  .max(500)
  .refine((values) => new Set(values).size === values.length);
export const reminderMinutes = z.literal([0, 15, 60, 1440]);
export const browserControls = z
  .array(z.enum(["focus", "fullscreen", "clipboard"]))
  .max(3)
  .refine((values) => new Set(values).size === values.length);
const settings = z.strictObject({
  reminderMinutes: reminderMinutes.default(0),
  versionId: z.uuid(),
  startsAt: instant,
  endsAt: instant,
  attemptLimit: z.int().min(1).max(2147483647),
  instructions: z
    .string()
    .trim()
    .max(3000)
    .refine((v) => !v.includes("\0")),
  navigation: z.enum(["free", "forward"]),
  security: z.enum(["standard", "browser", "webcam"]),
  browserControls: browserControls.default([]),
  release: z.enum(["manual", "immediate", "scheduled"]),
  releaseAt: instant.nullable(),
});
export const assignmentInput = settings
  .extend({ id: z.uuid(), everyone: z.boolean(), learners: ids, cohorts: ids })
  .refine(
    (v) =>
      v.security === "standard"
        ? v.browserControls.length === 0
        : v.browserControls.length > 0,
    "Select at least one browser control for browser proctoring only.",
  )
  .refine(
    (v) =>
      v.everyone
        ? v.learners.length + v.cohorts.length === 0
        : v.learners.length + v.cohorts.length > 0,
    "Select learners, cohorts or the whole organization.",
  )
  .refine(
    (v) => Date.parse(v.startsAt) < Date.parse(v.endsAt),
    "The deadline must follow the start.",
  )
  .refine(
    (v) =>
      v.release === "scheduled"
        ? v.releaseAt !== null &&
          Date.parse(v.releaseAt) >= Date.parse(v.endsAt)
        : v.releaseAt === null,
    "Scheduled release must be at or after the deadline.",
  );
export const reviewRequest = z.strictObject({
  input: assignmentInput,
  after: z.uuid().optional(),
});
export const scheduleRequest = z.strictObject({
  input: assignmentInput,
  hash: z.hash("sha256"),
});
export const assignmentQuery = z.strictObject({ after: z.uuid().optional() });
const roster = z.strictObject({
  items: z.array(learnerRow),
  next: z.uuid().nullable(),
});
export const assignmentReview = roster.extend({
  hash: z.hash("sha256"),
  count: z.int().positive(),
  title: z.string(),
  number: z.int(),
  durationMinutes: z.int(),
});
export const assignmentRow = settings.extend({
  revision: z.int().nonnegative(),
  id: z.uuid(),
  title: z.string(),
  number: z.int(),
  durationMinutes: z.int(),
  count: z.int(),
  extendedUntil: instant.nullable(),
  canEditSchedule: z.boolean(),
  status: z.enum(["scheduled", "active", "closed", "cancelled"]),
});
export const assignmentPage = z.strictObject({
  items: z.array(assignmentRow),
  next: z.uuid().nullable(),
});
export const accommodation = z.strictObject({
  revision: z.int().nonnegative(),
  extraMinutes: z.int().min(0).max(2147483647),
  deadline: instant,
});
export const accommodationRequest = accommodation.extend({
  membershipId: z.uuid(),
});
export const attemptSnapshot = z.strictObject({
  monitoring: z
    .strictObject({
      lastContactAt: instant,
      attention: z.int().nonnegative(),
      gaps: z.int().nonnegative(),
      takeovers: z.int().nonnegative(),
    })
    .optional(),
  number: z.int().positive(),
  startedAt: instant,
  deadline: instant,
  finishedAt: instant.nullable(),
  state: z.enum(["inProgress", "finalizing", "manual", "expired", "closed"]),
  answered: z.int().nonnegative(),
  total: z.int().positive(),
});
export const cameraAlternative = z.enum(["requested", "approved", "declined"]);
export const requestAlternative = z.strictObject({
  expectedUserId: z.string().min(1).max(255),
});
export const decideAlternative = z.strictObject({
  membershipId: z.uuid(),
  decision: z.enum(["approved", "declined"]),
});
export const alternativeResult = z.strictObject({ status: cameraAlternative });
export const assignmentRecipient = learnerRow.extend({
  cameraAlternative: cameraAlternative.optional(),
  timing: accommodation,
  attempt: attemptSnapshot.nullable(),
});
export const assignmentDetail = roster.extend({
  liveMonitoring: z.boolean(),
  observedAt: instant,
  assignment: assignmentRow,
  items: z.array(assignmentRecipient),
});
const metric = z.int().nonnegative();
export const assignmentAnalytics = z.strictObject({
  eligible: metric,
  started: metric,
  completed: metric,
  pending: metric,
  graded: metric,
  assessed: metric,
  passed: metric,
  average: z.number().min(0).max(100).nullable(),
  bands: z.array(metric).length(5),
});
export const monitorFilter = z.enum([
  "all",
  "active",
  "waiting",
  "submitted",
  "uncertain",
  "flagged",
]);
export const gradingFilter = z.enum(["all", "pending", "review", "graded"]);
export const gradingQuery = assignmentQuery.extend({
  filter: gradingFilter.optional(),
});
export const gradingPage = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      learner: z.string(),
      email: z.string(),
      number: z.int().positive(),
      submittedAt: instant,
      status: gradingFilter.exclude(["all"]),
    }),
  ),
  next: z.uuid().nullable(),
});
export const monitorQuery = assignmentQuery.extend({
  filter: monitorFilter.optional(),
});
export const monitoringPage = assignmentPage.extend({ enabled: z.boolean() });
const count = z.int().nonnegative();
export const monitorCounts = z.strictObject({
  all: count,
  active: count,
  uncertain: count,
  submitted: count,
  waiting: count,
  flagged: count,
});
export const monitoringDetail = assignmentDetail.extend({
  counts: monitorCounts,
  items: z.array(
    assignmentRecipient.extend({
      needsReview: z.boolean(),
      uncertain: z.boolean(),
    }),
  ),
});
export const stopRequest = z.strictObject({
  action: z.enum(["cancel", "close"]),
});

export const assignmentDefaults = z.strictObject({
  canCheckWebcam: z.boolean(),
  canUseBrowser: z.boolean(),
  attemptLimit: z.int().min(1).max(20),
  release: settings.shape.release,
  canUseCohorts: z.boolean(),
});

const revision = z.int().nonnegative();
export const assignmentEdit = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("schedule"),
    reminderMinutes: reminderMinutes.optional(),
    revision,
    startsAt: instant,
    endsAt: instant,
  }),
  z.strictObject({
    action: z.literal("add"),
    revision,
    learners: ids.refine((ids) => ids.length > 0),
  }),
  z.strictObject({
    action: z.literal("remove"),
    revision,
    membershipId: z.uuid(),
  }),
]);

const learnerWindow = z.enum(["available", "upcoming", "closed", "cancelled"]);
export const myAssignmentsQuery = assignmentQuery.extend({
  window: z.enum(["available", "upcoming", "past"]),
});
export const examReceipt = z.strictObject({
  state: z.literal("submitted"),
  grading: z.enum(["pending", "complete"]),
  release: z.enum(["unreleased", "released"]),
  id: z.uuid(),
  number: z.int(),
  finishedAt: instant,
  outcome: z.enum(["manual", "expired", "closed"]),
});
export const learnerAssignment = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  versionNumber: z.int().positive(),
  startsAt: instant,
  deadline: instant,
  durationMinutes: z.int().positive(),
  attemptLimit: z.int().positive(),
  window: learnerWindow,
  used: z.int().nonnegative(),
  current: z.strictObject({ revision: z.int(), deadline: instant }).nullable(),
  receipt: examReceipt.nullable(),
});
export const learnerAssignments = z.strictObject({
  items: z.array(learnerAssignment),
  next: z.uuid().nullable(),
});
const capturePolicy = z.strictObject({
  intervalSeconds: z.int().min(30).max(600),
  retentionHours: z.int().min(1).max(168),
});
export const learnerInstructions = learnerAssignment.extend({
  capturePolicy: capturePolicy.optional(),
  cameraAlternative: cameraAlternative.optional(),
  instructions: z.string(),
  assessmentInstructions: z.string(),
  navigation: settings.shape.navigation,
  security: settings.shape.security,
  browserControls,
  serverTime: instant,
});

const option = z.int().nonnegative();
export const examAnswer = z.union([
  z
    .string()
    .max(10000)
    .refine((v) => !v.includes("\0") && !/[\uD800-\uDFFF]/u.test(v)),
  z.array(option).max(50),
]);
const control = {
  expectedUserId: z.string().min(1).max(255),
  number: z.int().positive(),
  clientId: z.uuid(),
  revision: option,
};
const fileType = z.enum(["image/png", "image/jpeg", "application/pdf"]);
export const examUpload = z.strictObject({
  contentType: fileType,
  bytes: z.int().positive().max(5242880),
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(180)
    .regex(/^[^/\\\p{Cc}\p{Cf}\p{Cs}]+$/u),
});
export const examCommand = z.discriminatedUnion("action", [
  z.strictObject({
    ...control,
    confirmedControls: browserControls.optional(),
    confirmedCapture: capturePolicy.optional(),
    action: z.enum(["start", "resume", "read", "submit"]),
  }),
  z.strictObject({
    ...control,
    action: z.literal("save"),
    position: option,
    answer: examAnswer,
  }),
  z.strictObject({
    ...control,
    action: z.literal("flag"),
    position: option,
    flagged: z.boolean(),
  }),
  z.strictObject({
    ...control,
    position: option,
    action: z.literal("reserve"),
    file: examUpload,
  }),
  z.strictObject({
    ...control,
    position: option,
    action: z.enum(["scan", "attach", "discard"]),
    assetId: z.uuid(),
  }),
  z.strictObject({ ...control, action: z.literal("move"), position: option }),
]);
export const browserReport = z.strictObject({
  expectedUserId: control.expectedUserId,
  clientId: control.clientId,
  attemptId: z.uuid(),
  kind: z.enum(["hidden", "blur", "fullscreenExit", "cameraInterrupted"]),
});
export const reportResult = z.strictObject({ recorded: z.boolean() });
export const examState = z.strictObject({
  state: z.literal("active"),
  id: z.uuid(),
  number: z.int(),
  revision: option,
  deadline: instant,
  serverTime: instant,
  position: option,
  total: z.int().positive(),
  answered: z.array(option),
  flagged: z.array(option),
  missingRequired: z.array(option),
  upload: z.strictObject({ id: z.uuid(), url: z.url() }).optional(),
  files: z
    .array(
      examUpload.extend({
        id: z.uuid(),
        attached: z.boolean(),
        state: z.enum(["pending", "scanning", "ready", "rejected"]),
      }),
    )
    .default([]),
  answer: examAnswer,
  question: z.strictObject({
    prompt: z.string(),
    required: z.boolean(),
    type: z.enum(["choice", "boolean", "gap", "written", "file"]),
    image: z.strictObject({ alt: z.string(), url: z.url() }).optional(),
    limits: z
      .strictObject({
        allowedTypes: z.array(fileType),
        maxFiles: z.int().positive(),
        maxBytesPerFile: z.int().positive(),
      })
      .optional(),
    multiple: z.boolean(),
    options: z.array(z.string()),
  }),
});
export const examResponse = z.discriminatedUnion("state", [
  examState,
  examReceipt,
]);

export const signalQuery = assignmentQuery.extend({ membershipId: z.uuid() });
export const historyQuery = assignmentQuery.extend({ signalId: z.uuid() });
export const signalDecision = z.enum(["followUp", "technical", "cleared"]);
export const reviewSignalInput = z.strictObject({
  signalId: z.uuid(),
  revision: z.int().nonnegative(),
  decision: signalDecision,
  note: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .refine((s) => !s.includes("\0")),
});
export const signalReview = reviewSignalInput.extend({
  id: z.uuid(),
  createdAt: instant,
});
export const signalHistory = z.strictObject({
  items: z.array(signalReview),
  next: z.uuid().nullable(),
});
export const signalKind = z.enum([
  "cameraInterrupted",
  "blur",
  "hidden",
  "fullscreenExit",
  "connectionGap",
  "takeover",
]);
export const alertQuery = assignmentQuery.extend({
  kind: signalKind.optional(),
  unread: z.literal("true").optional(),
});
export const alertRead = z.strictObject({ signalId: z.uuid() });
export const alertPage = z.strictObject({
  unread: z.int().nonnegative(),
  next: z.uuid().nullable(),
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      kind: signalKind,
      attempt: z.int().positive(),
      learner: z.string(),
      recordedAt: instant,
      readAt: instant.nullable(),
    }),
  ),
});
export const signalTimeline = z.strictObject({
  items: z.array(
    z.strictObject({
      id: z.uuid(),
      attempt: z.int().positive(),
      recordedAt: instant,
      kind: z.union([signalKind, z.literal("snapshot")]),
      evidenceExpiresAt: instant.optional(),
      latest: signalReview.nullable(),
    }),
  ),
  next: z.uuid().nullable(),
});

const evidenceScope = z.strictObject({
  expectedUserId: z.string().min(1).max(255),
  clientId: z.uuid(),
  attemptId: z.uuid(),
});
export const evidenceCommand = z.discriminatedUnion("action", [
  evidenceScope.extend({
    action: z.literal("reserve"),
    bytes: z.int().min(1).max(1048576),
    contentType: z.enum(["image/png", "image/jpeg"]),
  }),
  evidenceScope.extend({ action: z.literal("submit"), assetId: z.uuid() }),
]);
export const evidenceUpload = z.union([
  z.strictObject({ id: z.uuid(), url: z.url() }),
  z.strictObject({ id: z.uuid(), submitted: z.literal(true) }),
]);
export const evidenceAccess = z.strictObject({ signalId: z.uuid() });
export const evidenceGrant = z.strictObject({
  url: z.url(),
  seconds: z.int().min(1).max(30),
});
