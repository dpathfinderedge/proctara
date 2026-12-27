BEGIN;
CREATE TYPE "TestInvoiceState" AS ENUM ('pending','attention','unverified','paid','reversed');
CREATE TABLE "TestInvoice" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "checkoutId" TEXT NOT NULL,
  "invoiceCode" TEXT NOT NULL UNIQUE,
  "providerId" TEXT UNIQUE,
  "state" "TestInvoiceState" NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "paidAt" TIMESTAMP(3),
  "checkedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId","checkoutId") REFERENCES "TestRenewal" ("organizationId","checkoutId") ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK ("periodStart" < "periodEnd"),
  CHECK (("state" = 'paid') = ("paidAt" IS NOT NULL)),
  CHECK ("state" NOT IN ('paid','reversed') OR "providerId" IS NOT NULL)
);
CREATE INDEX "TestInvoice_organizationId_periodStart_id_idx" ON "TestInvoice" ("organizationId","periodStart","id");
CREATE INDEX "TestInvoice_checkoutId_idx" ON "TestInvoice" ("checkoutId");
-- Backfill even completed tests via a fresh read. No synthetic invoice rows.
UPDATE "TestRenewal" SET "dueAt" = CURRENT_TIMESTAMP, "version" = "version" + 1
WHERE "subscriptionCode" IS NOT NULL AND "dueAt" IS NULL;
COMMIT;
