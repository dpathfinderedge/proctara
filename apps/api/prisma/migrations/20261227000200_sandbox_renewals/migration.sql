BEGIN;
-- Test mode only. A provider subscription cannot assign a commercial plan.
CREATE UNIQUE INDEX "TestCheckout_organizationId_id_key" ON "TestCheckout" ("organizationId","id");
CREATE TYPE "TestRenewalState" AS ENUM ('waiting','active','attention','nonRenewing','cancelled','completed','review','unstarted');
CREATE TABLE "TestRenewal" (
  "checkoutId" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "planCode" TEXT NOT NULL,
  "customerId" TEXT,
  "subscriptionCode" TEXT UNIQUE,
  "state" "TestRenewalState" NOT NULL DEFAULT 'waiting',
  "nextPaymentAt" TIMESTAMP(3),
  "stopSessionId" TEXT,
  "stopSentAt" TIMESTAMP(3),
  "dueAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 0,
  "failures" INTEGER NOT NULL DEFAULT 0,
  "checkedAt" TIMESTAMP(3),
  UNIQUE ("organizationId","checkoutId"),
  FOREIGN KEY ("organizationId","checkoutId") REFERENCES "TestCheckout" ("organizationId","id") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK ("state" NOT IN ('active','attention','nonRenewing') OR ("customerId" IS NOT NULL AND "subscriptionCode" IS NOT NULL))
);
-- The organization lock guards admission. Late provider confirmations must remain manageable.
CREATE UNIQUE INDEX "TestRenewal_one_pending_per_org" ON "TestRenewal" ("organizationId")
  WHERE "state" = 'waiting' AND "customerId" IS NULL;
CREATE INDEX "TestRenewal_dueAt_idx" ON "TestRenewal" ("dueAt");
COMMIT;
