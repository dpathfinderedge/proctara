BEGIN;
-- Keep existing account and test-invoice messages intact. A new subscription
-- notice must bind both the change and its recipient to the same workspace.
CREATE UNIQUE INDEX "SubscriptionChange_organizationId_id_key"
  ON "SubscriptionChange" ("organizationId", "id");
ALTER TABLE "Notice"
  ADD COLUMN "subscriptionOrganizationId" TEXT,
  ADD COLUMN "subscriptionChangeId" BIGINT,
  ADD CONSTRAINT "Notice_one_billing_source" CHECK
    ("subscriptionOrganizationId" IS NULL OR "billingOrganizationId" IS NULL),
  ADD CONSTRAINT "Notice_subscription_change_fkey"
    FOREIGN KEY ("subscriptionOrganizationId", "subscriptionChangeId")
    REFERENCES "SubscriptionChange" ("organizationId", "id")
    MATCH FULL ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD CONSTRAINT "Notice_subscription_member_fkey"
    FOREIGN KEY ("subscriptionOrganizationId", "userId")
    REFERENCES "Membership" ("organizationId", "userId")
    ON UPDATE RESTRICT ON DELETE RESTRICT;
CREATE UNIQUE INDEX "Notice_subscription_recipient_key"
  ON "Notice" ("subscriptionChangeId", "userId");
COMMIT;
