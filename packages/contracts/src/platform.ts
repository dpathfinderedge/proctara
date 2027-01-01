import { z } from "zod";
import { exportStatus } from "./exports.js";
import { checkoutStatus, renewalStatus, testInvoice } from "./checkouts.js";
import {
  billingOverview,
  paymentSummary,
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
export const subscriptionListQuery = directoryQuery
  .omit({ sort: true })
  .extend({
    sort: z.enum(["ending", "name"]).optional(),
  });
export const platformSubscriptionList = z.strictObject({
  asOf: z.iso.datetime(),
  total: platformDirectory.shape.total,
  items: z
    .array(
      summary.omit({ createdAt: true }).extend({
        periodEnd: z.iso.datetime().nullable(),
        price: billingOverview.shape.current.shape.price,
      }),
    )
    .max(directoryPageSize),
});

export const paymentSource = z.enum(["settled", "checkouts", "invoices"]);
export const paymentStates = {
  settled: z.enum(["settled"]),
  checkouts: checkoutStatus.shape.state,
  invoices: testInvoice.shape.state,
};
export const paymentListQuery = directoryQuery
  .pick({ q: true, page: true })
  .extend({
    source: paymentSource.optional(),
    state: z
      .union([
        paymentStates.settled,
        paymentStates.checkouts,
        paymentStates.invoices,
        z.literal("all"),
      ])
      .optional(),
  })
  .refine(
    ({ source, state }) =>
      !state ||
      state === "all" ||
      paymentStates[source ?? "settled"].safeParse(state).success,
    { path: ["state"], message: "Choose a status for this payment source." },
  );

const workspace = summary.pick({ id: true, name: true });
const transaction = z.string().regex(/^[1-9]\d{0,24}$/);
export const platformPayment = z.discriminatedUnion("kind", [
  paymentSummary.extend({
    kind: z.literal("settled"),
    state: z.literal("settled"),
    workspace,
    transaction,
  }),
  checkoutStatus
    .pick({
      reference: true,
      state: true,
      tier: true,
      cadence: true,
      currency: true,
      amountMinor: true,
      createdAt: true,
    })
    .extend({
      kind: z.literal("checkouts"),
      workspace,
      transaction: transaction.nullable(),
      updatedAt: z.iso.datetime(),
      nextCheck: z.iso.datetime().nullable(),
      renewal: renewalStatus.shape.state.nullable(),
    }),
  testInvoice.extend({
    kind: z.literal("invoices"),
    workspace,
    transaction: transaction.nullable(),
    nextCheck: z.iso.datetime().nullable(),
  }),
]);
export const platformPaymentList = z.strictObject({
  sandboxAvailable: z.boolean(),
  asOf: z.iso.datetime(),
  total: platformDirectory.shape.total,
  items: z.array(platformPayment).max(directoryPageSize),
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

export const usageQuery = directoryQuery
  .pick({ q: true, tier: true, page: true })
  .extend({
    days: z.enum(["7", "30", "90"]).optional(),
    sort: z.enum(["starts", "storage", "learners", "name"]).optional(),
  });

const usageCount = z.int().nonnegative();
const activity = z.strictObject({
  starts: usageCount,
  monitored: usageCount,
  webcam: usageCount,
});

export const usageReport = z.strictObject({
  asOf: z.iso.datetime(),
  total: usageCount,
  current: platformOrganization.shape.usage,
  daily: z
    .array(activity.extend({ date: z.iso.date() }))
    .min(7)
    .max(90),
  items: z
    .array(
      platformOrganization
        .pick({ id: true, name: true, tier: true, limits: true, usage: true })
        .extend(activity.shape),
    )
    .max(directoryPageSize),
});

const supportCount = z.int().nonnegative();
const optionalDate = z.iso.datetime().nullable();
export const supportOverview = summary
  .pick({ id: true, name: true, access: true, tier: true, state: true })
  .extend({
    asOf: z.iso.datetime(),
    periodEnd: optionalDate,
    expiryDueSince: optionalDate,
    invitations: supportCount,
    live: supportCount,
    finalizationDue: supportCount,
    oldestDeadline: optionalDate,
    gradingDue: supportCount,
    receiptsDue: supportCount,
    messagesDue: supportCount,
    exportsPending: supportCount,
    exportsFailed: supportCount,
    noticeBatchesDue: supportCount,
    settled: supportCount,
    latestPayment: optionalDate,
    sandbox: z
      .strictObject({
        checkoutReviews: supportCount,
        renewalReviews: supportCount,
        invoiceReviews: supportCount,
        nextCheck: optionalDate,
      })
      .nullable(),
  });
export const supportLookup = z.strictObject({
  kind: z.enum(["attempt", "export", "receipt"]),
  reference: z.uuid("Enter the full ID, including the hyphens."),
});
export const supportResult = z.strictObject({
  asOf: z.iso.datetime(),
  record: z
    .discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("attempt"),
        state: z.enum(["live", "due", "submitted"]),
        startedAt: z.iso.datetime(),
        deadline: z.iso.datetime(),
        finishedAt: optionalDate,
        receiptDueAt: optionalDate,
      }),
      exportStatus
        .pick({ state: true, createdAt: true, expiresAt: true, issue: true })
        .extend({
          kind: z.literal("export"),
          attempts: supportCount,
          retryAt: optionalDate,
        }),
      paymentSummary
        .pick({ paidAt: true, periodStart: true, periodEnd: true })
        .extend({
          kind: z.literal("receipt"),
        }),
    ])
    .nullable(),
});
