BEGIN;
CREATE UNIQUE INDEX "TestInvoice_organizationId_id_key" ON "TestInvoice" ("organizationId","id");
-- Keep completed dispatch keys so a later duplicate cannot restart delivery.
CREATE TABLE "TestInvoiceDispatch" (
  "organizationId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "state" "TestInvoiceState" NOT NULL CHECK ("state" IN ('pending','paid','attention')),
  "afterMember" TEXT,
  "dueAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("organizationId","invoiceId","state"),
  FOREIGN KEY ("organizationId","invoiceId") REFERENCES "TestInvoice" ("organizationId","id") ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX "TestInvoiceDispatch_dueAt_idx" ON "TestInvoiceDispatch"("dueAt");
ALTER TABLE "Notice"
  ADD COLUMN "billingOrganizationId" TEXT,
  ADD COLUMN "billingInvoiceId" TEXT,
  ADD COLUMN "billingState" "TestInvoiceState",
  ADD CONSTRAINT "Notice_billing_dispatch_fkey" FOREIGN KEY ("billingOrganizationId","billingInvoiceId","billingState")
    REFERENCES "TestInvoiceDispatch" ("organizationId","invoiceId","state") MATCH FULL ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD CONSTRAINT "Notice_billing_member_fkey" FOREIGN KEY ("billingOrganizationId","userId")
    REFERENCES "Membership" ("organizationId","userId") ON UPDATE RESTRICT ON DELETE RESTRICT;
CREATE UNIQUE INDEX "Notice_invoice_recipient_key" ON "Notice" ("billingOrganizationId","billingInvoiceId","billingState","userId");
COMMIT;
