BEGIN;
-- Existing checkouts keep their own synthetic customer and transaction flow.
ALTER TABLE "TestCheckout"
  ADD COLUMN "replacesId" TEXT,
  ADD COLUMN "customerReference" TEXT,
  ADD COLUMN "startsAt" TIMESTAMP(3),
  ADD CONSTRAINT "TestCheckout_organizationId_replacesId_fkey"
    FOREIGN KEY ("organizationId", "replacesId")
    REFERENCES "TestRenewal" ("organizationId", "checkoutId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "TestCheckout_schedule_check" CHECK (
    ("replacesId" IS NULL AND "customerReference" IS NULL AND "startsAt" IS NULL)
    OR ("replacesId" IS NOT NULL AND "replacesId" <> "id" AND "customerReference" IS NOT NULL
        AND "startsAt" IS NOT NULL AND "startsAt" > "createdAt" AND "sealedCode" IS NULL)
  );
CREATE INDEX "TestCheckout_organizationId_replacesId_idx" ON "TestCheckout" ("organizationId","replacesId");
CREATE INDEX "TestCheckout_customerReference_idx" ON "TestCheckout" ("customerReference");
COMMIT;
