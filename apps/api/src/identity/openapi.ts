import { z } from "zod";
import {
  paymentPage,
  enterpriseReview,
  platformSubscriptions,
  subscriptionHistoryQuery,
  platformSubscriptionList,
  catalogQuery,
  catalogTier,
  platformPlans,
  planReview,
  revisePlan,
  subscriptionListQuery,
  platformPaymentList,
  paymentListQuery,
  enterpriseDecision,
  enterpriseLimitDecision,
  platformOverview,
  usageReport,
  usageQuery,
  platformAuditLog,
  platformAuditQuery,
  publicSite,
  publicInquiry,
  inquiryReceipt,
  platformSettings,
  defaultsDecision,
  supportOverview,
  supportLookup,
  supportResult,
  directoryQuery,
  platformDirectory,
  platformOrganization,
  accessDecision,
  accessRecord,
  testReceipt,
  testInvoicePage,
  checkoutList,
  checkoutLink,
  checkoutRequest,
  checkoutStatus,
  billingOverview,
  startTrialRequest,
  trialActivation,
  enterpriseContact,
  enterpriseInquiry,
  exportRequest,
  exportSource,
  exportStatus,
  exportList,
  exportDownload,
  performanceReport,
  reportGroup,
  organizationInput,
  examCommand,
  browserReport,
  signalReview,
  evidenceAccess,
  evidenceCommand,
  evidenceGrant,
  evidenceUpload,
  alternativeResult,
  requestAlternative,
  decideAlternative,
  noticeCount,
  noticePage,
  assignmentAnalytics,
  monitorFilter,
  reviewAccess,
  resultPage,
  resultDetail,
  published,
  publishInput,
  gradeReview,
  gradeEdit,
  answerAccess,
  answerGrant,
  gradingFilter,
  gradingPage,
  monitoringDetail,
  monitoringPage,
  signalKind,
  alertRead,
  alertPage,
  signalHistory,
  signalTimeline,
  reviewSignalInput,
  reportResult,
  examResponse,
  bankPage,
  bankRow,
  bankSelection,
  importReport,
  importRequest,
  draftCreate,
  duplicateDraftInput,
  versionSummary,
  versionPage,
  draftEdit,
  draftRow,
  draftPage,
  oversightPage,
  draftRevision,
  invitationInput,
  membershipInput,
  meResponse,
  workspaceResponse,
  errorResponse,
  memberListResponse,
  memberDetailResponse,
  cohortInput,
  cohortChange,
  cohortPage,
  rosterInput,
  learnerPage,
  organizationSettings,
  auditPage,
  activityResponse,
  dashboardResponse,
} from "@proctara/contracts";
const id = z.object({ id: z.string() });
const asset = z.object({
  id: z.uuid(),
  state: z.enum(["pending", "scanning", "ready", "rejected", "deleted"]),
  url: z.url().nullable(),
});
import { assetInput as upload } from "../files/assets.js";
const org = z.object({ organizationId: z.string() });
const invite = z.object({
  id: z.string(),
  role: z.enum(["admin", "instructor", "learner"]),
  email: z.email(),
  expiresAt: z.string(),
  closedAt: z.string().nullable(),
});
const page = (row: z.ZodType) =>
  z.object({ items: z.array(row), next: z.string().nullable() });
import { versionDetail } from "../assessments/versions.js";
import {
  bankInput,
  bankChange,
  bankDetail,
  selectionResult,
} from "../assessments/bank.js";
import {
  learnerAssignments,
  learnerInstructions,
  assignmentEdit,
  assignmentDetail,
  assignmentPage,
  accommodation,
  accommodationRequest,
  assignmentDefaults,
  assignmentRow,
  reviewRequest,
  assignmentReview,
  scheduleRequest,
  stopRequest,
} from "@proctara/contracts";
const routes: [string, string, string, z.ZodType | "pdf", z.ZodType?][] = [
  [
    "assessments/{id}/questions",
    "get",
    "Read own active draft questions and answer keys",
    questionSheet,
  ],
  [
    "assessments/{id}/questions",
    "patch",
    "Replace ordered questions at the supplied draft revision",
    draftRow,
    questionEdit,
  ],
  [
    "assessments/{id}/versions",
    "post",
    "Publish the saved revision once",
    versionSummary,
    draftRevision,
  ],
  [
    "assessments/{id}/versions",
    "get",
    "List own published versions",
    versionPage,
  ],
  [
    "assessments/{id}/versions/{versionId}",
    "get",
    "Read an owned immutable snapshot",
    versionDetail,
  ],
  [
    "assessments/{id}/copies",
    "post",
    "Copy own saved assessment revision into an unpublished draft",
    draftRow,
    duplicateDraftInput,
  ],
  [
    "assignments/defaults",
    "get",
    "Load current organization scheduling defaults",
    assignmentDefaults,
  ],
  [
    "assignments/{id}/accommodations",
    "post",
    "Extend an eligible recipient timing",
    accommodation,
    accommodationRequest,
  ],
  [
    "assignments/{id}",
    "patch",
    "Revise assignment window or change roster",
    assignmentRow,
    assignmentEdit,
  ],
  [
    "assignments/{id}/candidates",
    "get",
    "Find eligible learners outside the saved roster",
    learnerPage,
  ],
  [
    "assignments/mine",
    "get",
    "List the current learner's assignments by personal availability",
    learnerAssignments,
  ],
  [
    "assignments/mine/{id}",
    "get",
    "Read learner instructions without beginning an attempt",
    learnerInstructions,
  ],
  [
    "assignments/mine/{id}/attempts",
    "post",
    "Start, resume, read, save, manage private files, flag, navigate or submit a personal attempt. expectedUserId must match the authenticated learner. Submitted receipts report grading as pending or complete. Unreleased receipts omit all marks and answers.",
    examResponse,
    examCommand,
  ],
  [
    "assignments/mine/{id}/signals",
    "post",
    "Record a configured browser indicator or camera interruption for the current learner session. Duplicate events within five seconds are coalesced.",
    reportResult,
    browserReport,
  ],
  [
    "assignments/live",
    "get",
    "List currently open assignments owned by the instructor when live monitoring is included",
    monitoringPage,
  ],
  [
    "assignments/{id}/monitoring",
    "get",
    "Filter latest learner sessions and show whole-assignment counts. Review and connection filters overlap attempt states.",
    monitoringDetail,
  ],
  [
    "assignments/mine/results",
    "get",
    "List own submitted attempts with highest released scores",
    resultPage,
  ],
  [
    "assignments/mine/results/{id}",
    "get",
    "Read one released result for the authenticated learner",
    resultDetail,
  ],
  [
    "assignments/{id}/grading/{attemptId}/answer-review",
    "patch",
    "Allow or withdraw review of own submitted responses after all deliveries close",
    reviewAccess,
    reviewAccess,
  ],
  [
    "assignments/{id}/grading/{attemptId}/release",
    "post",
    "Publish a finalized manual result at the reviewed revision",
    published,
    publishInput,
  ],
  [
    "assignments/{id}/analytics",
    "get",
    "Instructor summary of eligible recipients, pending submissions and highest finalized scores in 20 percentage point bands",
    assignmentAnalytics,
  ],
  [
    "assignments/{id}/grading",
    "get",
    "List the instructor's submitted attempts by grading status, newest first",
    gradingPage,
  ],
  [
    "assignments/{id}/grading/{attemptId}",
    "get",
    "Read one owned submission with marks and the latest 20 revisions",
    gradeReview,
  ],
  [
    "assignments/{id}/grading/{attemptId}",
    "patch",
    "Save one question or overall feedback against the current revision",
    gradeReview,
    gradeEdit,
  ],
  [
    "assignments/{id}/grading/{attemptId}/file-access",
    "post",
    "Grant audited access to one scanned answer for 30 seconds",
    answerGrant,
    answerAccess,
  ],
  ["assignments", "get", "List own assignments", assignmentPage],
  [
    "assignments/review",
    "post",
    "Review unique eligible recipients for a published version",
    assignmentReview,
    reviewRequest,
  ],
  [
    "assignments",
    "post",
    "Schedule a reviewed roster",
    assignmentRow,
    scheduleRequest,
  ],
  [
    "assignments/{id}",
    "get",
    "Read an owned assignment and recipients. Return latest completed attempts unless liveMonitoring grants active timing and counts.",
    assignmentDetail,
  ],
  [
    "assignments/{id}/alerts",
    "get",
    "Read monitoring alerts and total unread count across eligible attempts",
    alertPage,
  ],
  [
    "assignments/{id}/alerts/read",
    "post",
    "Mark one authorized monitoring alert read without changing its review",
    alertRead,
    alertRead,
  ],
  [
    "assignments/mine/{id}/camera-requests",
    "post",
    "Request a browser-only alternative before the first attempt",
    alternativeResult,
    requestAlternative,
  ],
  [
    "assignments/{id}/camera-decisions",
    "post",
    "Decide a learner request as the assigned instructor before admission",
    alternativeResult,
    decideAlternative,
  ],
  [
    "assignments/mine/{id}/evidence",
    "post",
    "Reserve or submit a single private image for an active webcam session in development or tests",
    evidenceUpload,
    evidenceCommand,
  ],
  [
    "assignments/{id}/evidence-access",
    "post",
    "Issue a short-lived audited instructor grant for a validated image",
    evidenceGrant,
    evidenceAccess,
  ],
  [
    "assignments/{id}/signals",
    "get",
    "Read browser signals, camera interruptions and still metadata across an owned assignment recipient’s eligible attempts, newest first",
    signalTimeline,
  ],
  [
    "assignments/{id}/signal-reviews",
    "get",
    "Read private review history for an authorized signal",
    signalHistory,
  ],
  [
    "assignments/{id}/signal-reviews",
    "post",
    "Append a private instructor review at the expected revision, starting at zero",
    signalReview,
    reviewSignalInput,
  ],
  [
    "assignments/{id}/stop",
    "post",
    "Cancel a future assignment or close an active one",
    assignmentRow,
    stopRequest,
  ],
  ["question-bank", "get", "Filter own bank questions", bankPage],
  ["question-bank", "post", "Create a private question", bankRow, bankInput],
  ["question-bank/{id}", "get", "Read own question and key", bankDetail],
  [
    "question-bank/{id}",
    "patch",
    "Update a saved question",
    bankRow,
    bankChange,
  ],
  [
    "question-bank/{id}/duplicate",
    "post",
    "Duplicate a private question",
    bankRow,
    draftRevision,
  ],
  [
    "question-bank/{id}/archive",
    "post",
    "Archive a private question",
    bankRow,
    draftRevision,
  ],
  [
    "question-bank/selections",
    "post",
    "Resolve private questions for draft insertion",
    selectionResult,
    bankSelection,
  ],
  [
    "question-bank/imports",
    "post",
    "Check or confirm a question CSV",
    importReport,
    importRequest,
  ],
  ["assessments", "get", "List own drafts or archived assessments", draftPage],
  [
    "assessments",
    "post",
    "Create an instructor draft using workspace defaults",
    draftRow,
    draftCreate,
  ],
  [
    "assessments/{id}",
    "patch",
    "Replace own draft settings at the supplied revision",
    draftRow,
    draftEdit,
  ],
  [
    "assessments/{id}/archive",
    "post",
    "Archive an active draft",
    draftRow,
    draftRevision,
  ],
  ["assessments/{id}", "delete", "Delete an unused draft", id, draftRevision],
  [
    "assets",
    "post",
    "Reserve private image storage and obtain a five-minute PUT URL",
    z.object({ id: z.uuid(), url: z.url() }),
    upload,
  ],
  [
    "assets",
    "get",
    "Current authorized logo and own workspace avatar",
    z.array(asset.extend({ purpose: z.enum(["logo", "avatar"]) })),
  ],
  [
    "assets/{id}",
    "get",
    "Read validation state and a sixty-second URL for a ready image",
    asset,
  ],
  ["assets/{id}/submit", "post", "Queue private image validation", asset],
  [
    "assets/{id}",
    "delete",
    "Remove image and schedule private object cleanup",
    id,
  ],
  [
    "organization/payments",
    "get",
    "Read up to ten settled workspace payments as admin, newest payments first",
    paymentPage,
  ],
  [
    "organization/payments/{id}/receipt",
    "get",
    "Download a paid receipt by receipt UUID as admin and audit the access",
    "pdf",
  ],
  [
    "organization/test-invoices",
    "get",
    "Read ten recurring test invoices as admin, newest periods first",
    testInvoicePage,
  ],
  [
    "organization/test-invoices/{id}/receipt",
    "get",
    "Fetch a verified paid test receipt as admin",
    testReceipt,
  ],
  [
    "organization/test-checkouts",
    "get",
    "Read sandbox coverage, recurring checkout restrictions and up to ten payments with blocking subscriptions first as admin",
    checkoutList,
  ],
  [
    "organization/test-checkouts",
    "post",
    "Request a sandbox payment or schedule a recurring replacement for a verified stopped checkout at its paid boundary. Conflicts return 409. Test payments cannot grant access.",
    checkoutStatus,
    checkoutRequest,
  ],
  [
    "organization/test-checkouts/{id}/open",
    "post",
    "Open an unexpired Paystack test link as the initiating admin",
    checkoutLink,
    z.strictObject({}),
  ],
  [
    "organization/test-checkouts/{id}/stop",
    "post",
    "Request a verified stop to a sandbox renewal as admin",
    checkoutStatus,
    z.strictObject({}),
  ],
  [
    "organization/test-checkouts/{id}/verify",
    "post",
    "Schedule a test payment status check as admin",
    checkoutStatus,
    z.strictObject({}),
  ],
  [
    "organization/trials",
    "post",
    "Start the one-time 14-day Professional trial as an admin of an always-Free workspace. Replays return the active deadline without extending it.",
    trialActivation,
    startTrialRequest,
  ],
  [
    "organization/enterprise-inquiries",
    "post",
    "Queue an Enterprise sales inquiry as a workspace admin with explicit consent to share the verified account email",
    enterpriseContact,
    enterpriseInquiry,
  ],
  [
    "organization/billing",
    "get",
    "Read the admin plan, usage, trial eligibility, available pricing, Enterprise inquiry status and last ten subscription records",
    billingOverview,
  ],
  [
    "organization/settings",
    "get",
    "Read administrator organization settings",
    organizationSettings,
  ],
  [
    "organization/settings",
    "patch",
    "Update organization defaults",
    organizationSettings,
    organizationSettings,
  ],
  [
    "organization/audit",
    "get",
    "Search scoped audit activity newest first",
    auditPage,
  ],
  [
    "organization/assessments",
    "get",
    "Read organization assessment metadata as admin",
    oversightPage,
  ],
  [
    "organization/exports",
    "get",
    "List current session reports and plan availability",
    exportList,
  ],
  [
    "organization/exports",
    "post",
    "Queue a private filtered export for one hour. Repeat a request key to retrieve the original job.",
    exportStatus,
    exportRequest,
  ],
  [
    "organization/exports/{id}/download",
    "post",
    "Recheck access and sign a download for at most 60 seconds",
    exportDownload,
  ],
  [
    "organization/performance",
    "get",
    "Started assignments by local start date, highest finalized attempt per eligible learner per assignment. Search filters rows only.",
    performanceReport,
  ],
  [
    "organization/activity",
    "get",
    "Role-scoped deadlines, recent scores and activity. Learners receive only released scores.",
    activityResponse,
  ],
  [
    "organization/dashboard",
    "get",
    "Current organization counts",
    dashboardResponse,
  ],
  [
    "cohorts",
    "get",
    "List plan-eligible cohorts (archives for admins only)",
    cohortPage,
  ],
  ["cohorts", "post", "Create cohort within active quota", id, cohortInput],
  [
    "cohorts/{id}",
    "patch",
    "Edit, archive or restore cohort",
    id,
    cohortChange,
  ],
  [
    "cohorts/{id}/members",
    "get",
    "List currently eligible roster members",
    learnerPage,
  ],
  [
    "cohorts/{id}/members",
    "post",
    "Add eligible learners to cohort",
    id,
    rosterInput,
  ],
  [
    "cohorts/{id}/members",
    "delete",
    "Remove learners from cohort",
    id,
    rosterInput,
  ],
  [
    "cohorts/eligible-learners",
    "get",
    "Search active verified learners in the current organization (admins and instructors on all plans)",
    learnerPage,
  ],
  ["me", "get", "Current account and memberships", meResponse],
  [
    "organizations",
    "post",
    "Create or resume a Free organization",
    z.object({ id: z.string(), name: z.string(), plan: z.string() }),
    organizationInput,
  ],
  ["context", "post", "Select a verified membership", org, org],
  [
    "workspace",
    "get",
    "Active workspace with effective plan tier and trial indicator for admins",
    workspaceResponse,
  ],
  [
    "workspace",
    "patch",
    "Set administrator MFA policy",
    z.object({ requireAdminMfa: z.boolean() }),
    z.object({ requireAdminMfa: z.boolean() }),
  ],
  ["invitations", "get", "Pending workspace invitations", page(invite)],
  ["invitations", "post", "Issue an invitation", invite, invitationInput],
  ["invitations/{id}/resend", "post", "Renew an invitation", invite],
  ["invitations/{id}", "delete", "Cancel an invitation", id],
  [
    "accept",
    "post",
    "Accept invitation with matching verified email",
    org,
    z.object({ token: z.string() }),
  ],
  ["members", "get", "List workspace members", memberListResponse],
  [
    "members/{id}",
    "get",
    "Member details and recent membership activity",
    memberDetailResponse,
  ],
  ["members/{id}", "delete", "Remove membership while retaining history", id],
  [
    "members/{id}",
    "patch",
    "Change membership role or status",
    z.object({ id: z.string(), active: z.boolean(), role: z.string() }),
    membershipInput,
  ],
  [
    "public/site",
    "get",
    "Public comparison catalog and contact availability. Proposed plans are labeled in development and test only.",
    publicSite,
  ],
  [
    "public/inquiries",
    "post",
    "Queue a public sales or demo inquiry. Requires exact web Origin. Rate limited by address and email. Success confirms queueing only.",
    inquiryReceipt,
    publicInquiry,
  ],
  [
    "platform/settings",
    "get",
    "Read registration defaults and up to four prior revisions. Requires platform MFA and audits access.",
    platformSettings,
  ],
  [
    "platform/settings/revisions",
    "post",
    "Confirm defaults for future organizations with platform MFA. Existing organizations remain unchanged. Stale or unchanged revisions return 409.",
    platformSettings,
    defaultsDecision,
  ],
  [
    "platform/audit",
    "get",
    "Read up to 20 operator events newest first. Requires platform MFA. Filter by organization name or ID (q), exact operator ID, activity group or action and inclusive UTC dates (from and to). Pass next as before with the same filters. Only approved operator events are visible. Each read records a separate audit event without the search terms.",
    platformAuditLog,
  ],
  [
    "platform/usage",
    "get",
    "Read current usage, per-organization limits and daily starts for 7, 30 (default) or 90 UTC dates through now. Filter by literal organization name or exact ID and current plan. Totals cover all matches. Up to 20 organizations per page, sorted by starts by default. Monitored includes webcam. Requires audited platform MFA.",
    usageReport,
  ],
  [
    "platform/plans",
    "get",
    "Read the shared catalog and impact counts. Select a tier for its five latest edits and ten price records per page. Defaults to Free. Requires platform MFA and audits access.",
    platformPlans,
  ],
  [
    "platform/plans/{tier}/revisions",
    "post",
    "Confirm reviewed limits and capabilities with a reason. Only proposed Starter or Professional plans accept an optional NGN price in kobo. Cannot publish, reprice a contract or alter private terms.",
    planReview,
    revisePlan,
  ],
  [
    "platform/subscriptions",
    "get",
    "List effective subscriptions with recorded prices. Search by organization name or ID. Earliest term end first by default, open terms last. 20 per page. Requires platform MFA and records access.",
    platformSubscriptionList,
  ],
  [
    "platform/payments",
    "get",
    "List settled payments by default, or test checkouts and invoices in development and test only. Status must match the source. Search by organization, transaction ID or displayed reference. 20 per page. Requires platform MFA and records access.",
    platformPaymentList,
  ],
  [
    "platform/organizations",
    "get",
    "Search organizations by literal name or exact ID with plan and current status filters. Returns 20 per page, ordered by name or newest. Requires platform MFA and records access",
    platformDirectory,
  ],
  [
    "platform/organizations/{id}",
    "get",
    "Read organization metadata, effective terms and aggregate usage with platform MFA and audit",
    platformOrganization,
  ],
  [
    "platform/organizations/{id}/support",
    "get",
    "Read one organization's processing counts, effective access and reconciliation status. Requires platform MFA and records access. Test billing checks appear only in development and test.",
    supportOverview,
  ],
  [
    "platform/organizations/{id}/support/lookups",
    "post",
    "Look up an exact exam attempt, unexpired report export or settled payment receipt UUID in one organization. Requires platform MFA and a trusted Origin. Missing and out-of-scope records both return a null record. The lookup is audited and cannot trigger processing.",
    supportResult,
    supportLookup,
  ],
  [
    "platform/organizations/{id}/access",
    "post",
    "Change organization access with verified platform MFA, a reason and reviewed impact. Ordinary suspension requires no live attempts. Emergency suspension interrupts access without pausing deadlines. Stale decisions return 409.",
    accessRecord,
    accessDecision,
  ],
  [
    "platform/organizations/{id}/subscriptions",
    "get",
    "Read effective terms, current usage, available Enterprise changes and ten recorded revisions. Requires platform MFA and records access. Private limits are scoped to this organization.",
    platformSubscriptions,
  ],
  [
    "platform/organizations/{id}/enterprise/limits",
    "post",
    "Provision or revise a private manual Enterprise plan with six explicit limits. Requires platform MFA and a current review",
    enterpriseReview,
    enterpriseLimitDecision,
  ],
  [
    "platform/organizations/{id}/enterprise",
    "get",
    "Review a workspace and the available manual plan transition as a platform administrator with MFA",
    enterpriseReview,
  ],
  [
    "platform/organizations/{id}/enterprise",
    "post",
    "Apply the reviewed manual plan transition with MFA and audit it. Stale or unavailable terms return 409",
    enterpriseReview,
    enterpriseDecision,
  ],
  [
    "platform",
    "get",
    "Read audited platform totals, active terms, 30-day settled payment count, live exam use and operational alerts with platform MFA",
    platformOverview,
  ],
  [
    "sessions",
    "get",
    "List own active sessions",
    z.array(
      z.object({
        id: z.string(),
        createdAt: z.string(),
        userAgent: z.string().nullable(),
        current: z.boolean(),
      }),
    ),
  ],
  ["sessions/{id}", "delete", "Revoke own session", id],
  [
    "notices",
    "get",
    "Account and authorized workspace notifications, newest first, with total unread count",
    noticePage,
  ],
  ["notices/count", "get", "Count own unread notifications", noticeCount],
  ["notices/{id}/read", "post", "Mark own notification read", id],
  [
    "preferences",
    "patch",
    "Set optional notifications",
    z.object({ optionalNotices: z.boolean() }),
    z.object({ optionalNotices: z.boolean() }),
  ],
];
const json = (schema: z.ZodType) => ({
  "application/json": { schema: z.toJSONSchema(schema, { io: "input" }) },
});
export const identityPaths: Record<string, Record<string, unknown>> = {};
for (const [path, method, summary, output, input] of routes) {
  const key =
    (path.startsWith("assessments") ||
    path.startsWith("assignments") ||
    path.startsWith("question-bank")
      ? "/api/v1/"
      : "/api/v1/identity/") + path;
  const ops = (identityPaths[key] ??= {});
  const parameters = [];
  if (path === "platform/organizations/{id}/subscriptions") {
    parameters.push({
      name: "before",
      in: "query",
      required: false,
      description:
        "Exclusive revision cursor returned by this organization's preceding page",
      schema: z.toJSONSchema(subscriptionHistoryQuery.shape.before.unwrap()),
    });
  }
  if (path === "platform/plans/{tier}/revisions") {
    parameters.push({
      name: "tier",
      in: "path",
      required: true,
      schema: z.toJSONSchema(catalogTier),
    });
  }
  const listing =
    path === "platform/audit"
      ? platformAuditQuery
      : path === "platform/usage"
        ? usageQuery
        : path === "platform/plans"
          ? catalogQuery
          : path === "platform/organizations"
            ? directoryQuery
            : path === "platform/subscriptions"
              ? subscriptionListQuery
              : path === "platform/payments"
                ? paymentListQuery
                : null;
  if (listing) {
    for (const [name, field] of Object.entries(listing.shape)) {
      parameters.push({
        name,
        in: "query",
        required: false,
        schema: z.toJSONSchema(field.unwrap()),
      });
    }
  }
  if (path === "organization/exports" && method === "get")
    parameters.push({
      name: "source",
      in: "query",
      required: true,
      schema: z.toJSONSchema(exportSource),
    });
  if (path === "organization/performance") {
    for (const [name, schema] of Object.entries({
      group: z.toJSONSchema(reportGroup),
      from: { type: "string", format: "date" },
      to: { type: "string", format: "date" },
      versionId: {
        type: "string",
        format: "uuid",
        description:
          "Required for group=question. Returns question outcomes in published order in questions, with prompts only for the owning instructor. Search matches Q numbers and visible prompt text.",
      },
      cohortId: { type: "string", format: "uuid" },
      q: { type: "string", maxLength: 100 },
      page: { type: "integer", minimum: 1, maximum: 100000 },
    }))
      parameters.push({ name, in: "query", schema });
  }
  if (path === "assignments/{id}/grading")
    parameters.push({
      name: "filter",
      in: "query",
      schema: z.toJSONSchema(gradingFilter),
    });
  if (path === "assignments/{id}/monitoring")
    parameters.push({
      name: "filter",
      in: "query",
      schema: z.toJSONSchema(monitorFilter),
    });
  if (path.startsWith("notices"))
    parameters.push({
      name: "X-Proctara-Workspace",
      in: "header",
      required: false,
      description:
        "Required when the session has an active workspace. Omit otherwise.",
      schema: { type: "string", format: "uuid" },
    });
  if (path === "notices")
    parameters.push({
      name: "unread",
      in: "query",
      schema: { type: "string", enum: ["true"] },
    });
  if (path === "assignments/{id}/alerts")
    parameters.push(
      {
        name: "after",
        in: "query",
        schema: { type: "string", format: "uuid" },
      },
      { name: "kind", in: "query", schema: z.toJSONSchema(signalKind) },
      {
        name: "unread",
        in: "query",
        schema: { type: "string", enum: ["true"] },
      },
    );
  if (
    method === "get" &&
    (path === "assignments/{id}/signals" ||
      path === "assignments/{id}/signal-reviews")
  ) {
    for (const name of [
      path.endsWith("/signals") ? "membershipId" : "signalId",
      "after",
    ])
      parameters.push({
        name,
        in: "query",
        required: name !== "after",
        schema: { type: "string", format: "uuid" },
      });
  }
  if (path === "assignments/mine/results")
    for (const name of ["after", "assignmentId"])
      parameters.push({
        name,
        in: "query",
        schema: { type: "string", format: "uuid" },
      });
  if (path === "assignments/mine")
    parameters.push({
      name: "window",
      in: "query",
      required: true,
      schema: { type: "string", enum: ["available", "upcoming", "past"] },
    });
  if (
    (path === "assignments/live" ||
      path === "assignments/{id}/grading" ||
      path === "assignments/{id}/monitoring" ||
      path === "assignments" ||
      path === "assignments/mine" ||
      path === "assignments/{id}") &&
    method === "get"
  )
    parameters.push({
      name: "after",
      in: "query",
      schema: { type: "string", format: "uuid" },
    });
  if (path === "question-bank" && method === "get")
    for (const name of [
      "q",
      "after",
      "archived",
      "topic",
      "difficulty",
      "collection",
      "type",
    ])
      parameters.push({
        name,
        in: "query",
        required: false,
        schema: { type: "string" },
      });
  if (path.includes("{attemptId}"))
    parameters.push({
      name: "attemptId",
      in: "path",
      required: true,
      schema: { type: "string", format: "uuid" },
    });
  if (path.includes("{versionId}"))
    parameters.push({
      name: "versionId",
      in: "path",
      required: true,
      schema: { type: "string", format: "uuid" },
    });
  if (path.endsWith("/versions") && method === "get")
    parameters.push({
      name: "before",
      in: "query",
      required: false,
      schema: { type: "integer", minimum: 1 },
    });
  if (path.includes("{id}"))
    parameters.push({
      name: "id",
      in: "path",
      required: true,
      schema: { type: "string" },
    });
  if (
    path.startsWith("assessments") ||
    path.startsWith("assignments") ||
    path.startsWith("question-bank") ||
    path.startsWith("invitations") ||
    path.startsWith("members") ||
    path.startsWith("organization/") ||
    path.startsWith("cohorts") ||
    path.startsWith("assets") ||
    (path === "workspace" && method === "patch")
  )
    parameters.push({
      name: "X-Proctara-Workspace",
      in: "header",
      required: true,
      schema: { type: "string" },
    });
  if (
    method === "get" &&
    [
      "me",
      "invitations",
      "members",
      "notices",
      "organization/payments",
      "organization/test-invoices",
    ].includes(path)
  )
    parameters.push({
      name: "after",
      in: "query",
      required: false,
      schema: { type: "string" },
    });
  if (path === "members" && method === "get") {
    for (const name of ["q", "role", "status"])
      parameters.push({
        name,
        in: "query",
        required: false,
        schema: { type: "string" },
      });
  }
  if (
    method === "get" &&
    (path.startsWith("cohorts") ||
      path === "assignments/{id}/candidates" ||
      path === "organization/assessments" ||
      path === "organization/audit" ||
      path === "assessments")
  ) {
    for (const name of [
      "q",
      "after",
      ...(path === "cohorts" || path === "assessments" ? ["archived"] : []),
      ...(path === "organization/assessments" ? ["status"] : []),
      ...(path === "organization/audit" ? ["action", "from", "to"] : []),
    ])
      parameters.push({
        name,
        in: "query",
        required: false,
        schema: { type: "string" },
      });
  }
  ops[method] = {
    summary,
    description: path.startsWith("public/")
      ? "Public endpoint. Mutations require the exact web Origin."
      : "Requires a live, verified Better Auth cookie session. Mutations require the exact web Origin.",
    parameters,
    ...(input ? { requestBody: { required: true, content: json(input) } } : {}),
    responses: {
      200: {
        description: "Success",
        content:
          output === "pdf"
            ? {
                "application/pdf": {
                  schema: { type: "string", format: "binary" },
                },
              }
            : json(z.object({ data: output })),
      },
      ...(path === "assignments/mine/{id}/evidence"
        ? {
            429: {
              description:
                "An early reservation returns EVIDENCE_INTERVAL with the remaining wait in seconds.",
              headers: {
                "Retry-After": { schema: { type: "integer", minimum: 1 } },
              },
              content: json(errorResponse),
            },
          }
        : {}),
      default: {
        description: "Application error",
        content: json(errorResponse),
      },
    },
  };
}

import { questionSheet, questionEdit } from "../assessments/questions.js";
