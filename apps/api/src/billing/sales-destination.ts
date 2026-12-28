import type { Environment } from "../config.js";
import type { Tx } from "../identity/tenancy.js";

export type SalesSettings = Pick<
  Environment,
  "APP_ENV" | "MAIL_MODE" | "ENTERPRISE_SALES_EMAIL"
>;

// Proposed plans can only generate local mail. Switching the mail transport
// must never turn a test submission into a real sales lead.
export async function salesDestination(tx: Tx, env: SalesSettings) {
  const preview = env.APP_ENV === "development" || env.APP_ENV === "test";
  const to = preview
    ? env.MAIL_MODE === "mailpit" && "sales@proctara.test"
    : env.MAIL_MODE === "resend" && env.ENTERPRISE_SALES_EMAIL;
  if (!to) return null;
  const plan = await tx.plan.findFirst({
    where: { tier: "enterprise", ...(!preview && { proposed: false }) },
    select: { id: true },
  });
  return plan ? { preview, to } : null;
}
