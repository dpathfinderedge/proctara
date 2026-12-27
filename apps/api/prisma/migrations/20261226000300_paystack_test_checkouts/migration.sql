-- Additive test ledger. Proposed plans remain unassignable to organizations.
BEGIN;
CREATE UNIQUE INDEX "Plan_id_tier_key" ON "Plan"("id","tier");
CREATE TYPE "CheckoutState" AS ENUM ('queued','initializing','pending','confirmed','failed','cancelled','reversed','review');

CREATE TABLE "TestCheckout" (
  "id" TEXT PRIMARY KEY,
  "reference" TEXT NOT NULL UNIQUE,
  "binding" TEXT NOT NULL UNIQUE,
  "organizationId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "tier" "CatalogTier" NOT NULL CHECK ("tier" IN ('starter','professional')),
  "cadence" "BillingInterval" NOT NULL,
  "amountMinor" INTEGER NOT NULL CHECK ("amountMinor" BETWEEN 5000 AND 1000000),
  "currency" TEXT NOT NULL DEFAULT 'NGN' CHECK ("currency" = 'NGN'),
  "state" "CheckoutState" NOT NULL DEFAULT 'queued',
  "providerId" TEXT UNIQUE,
  "sealedCode" TEXT,
  "version" INTEGER NOT NULL DEFAULT 0,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextCheck" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership" ("organizationId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  FOREIGN KEY ("planId","tier") REFERENCES "Plan" ("id","tier") ON DELETE RESTRICT ON UPDATE RESTRICT,
  UNIQUE ("organizationId","requestKey")
);
CREATE INDEX "TestCheckout_nextCheck_idx" ON "TestCheckout"("nextCheck");
CREATE INDEX "TestCheckout_organizationId_createdAt_idx" ON "TestCheckout"("organizationId","createdAt");

CREATE TABLE "TestPaymentEvent" (
  "checkoutId" TEXT NOT NULL REFERENCES "TestCheckout"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "providerId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("checkoutId","kind","providerId")
);
COMMIT;
