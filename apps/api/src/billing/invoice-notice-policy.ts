import { z } from "zod";
import type { Prisma } from "../generated/prisma/client.js";

export const billingDelivery = z.strictObject({
  memberId: z.uuid(),
  organizationId: z.uuid(),
  noticeId: z.uuid(),
});

// This filter is shared by the worker, the inbox and delivery-time checks.
// A resolved failure or stopped renewal must no longer prompt an action.
export function currentInvoiceNotice(
  now: Date,
): Prisma.TestInvoiceDispatchWhereInput {
  return {
    OR: [
      {
        state: "pending",
        invoice: {
          state: "pending",
          periodStart: { gt: now },
          renewal: { state: "active", stopSessionId: null },
        },
      },
      { state: "attention", invoice: { state: "attention" } },
      { state: "paid", invoice: { state: "paid" } },
    ],
  };
}

export const billingAdmin = {
  role: "admin",
  active: true,
  removedAt: null,
  user: { disabled: false, emailVerified: true },
} as const;

export function billingRecipient(
  context: z.infer<typeof billingDelivery>,
  email: string,
): Prisma.NoticeWhereInput {
  return {
    id: context.noticeId,
    billingOrganizationId: context.organizationId,
    billingDispatch: currentInvoiceNotice(new Date()),
    billingMember: {
      ...billingAdmin,
      id: context.memberId,
      user: { ...billingAdmin.user, email },
    },
  };
}
