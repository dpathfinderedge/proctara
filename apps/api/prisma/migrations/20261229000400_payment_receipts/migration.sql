BEGIN;

-- Generate opaque handles independently of the payment processor. Older
-- payments have no trustworthy name snapshot and keep it null.
ALTER TABLE "SubscriptionPayment"
  ADD COLUMN "receiptId" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "workspaceName" TEXT;

CREATE UNIQUE INDEX "SubscriptionPayment_receiptId_key"
  ON "SubscriptionPayment" ("receiptId");
CREATE INDEX "SubscriptionPayment_organizationId_paidAt_receiptId_idx"
  ON "SubscriptionPayment" ("organizationId", "paidAt", "receiptId");

COMMIT;
