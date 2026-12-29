BEGIN;

-- The change already pins the exact plan, price revision and access deadline.
-- Historical manual assignments and sandbox invoices have no payment link.
CREATE TABLE "SubscriptionPayment" (
  "providerId" TEXT PRIMARY KEY CHECK ("providerId" ~ '^[1-9][0-9]{0,24}$'),
  "organizationId" TEXT NOT NULL,
  "changeId" BIGINT NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "paidAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SubscriptionPayment_period" CHECK ("periodStart" <= "paidAt"),
  CONSTRAINT "SubscriptionPayment_organizationId_changeId_key" UNIQUE ("organizationId", "changeId"),
  CONSTRAINT "SubscriptionPayment_organizationId_changeId_fkey" FOREIGN KEY ("organizationId", "changeId")
    REFERENCES "SubscriptionChange" ("organizationId", id) ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE TRIGGER immutable_subscription_payment BEFORE UPDATE OR DELETE ON "SubscriptionPayment"
  FOR EACH ROW EXECUTE FUNCTION preserve_billing_record();

COMMIT;
