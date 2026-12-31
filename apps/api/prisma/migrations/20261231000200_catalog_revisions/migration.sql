BEGIN;
-- Additive journal. Existing plan terms are observed at the first edit.
CREATE TABLE "CatalogRevision" (
  id BIGSERIAL PRIMARY KEY,
  "planId" TEXT NOT NULL REFERENCES "Plan"(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  "priceId" TEXT,
  "actorId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  reason TEXT NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 5 AND 300),
  workspaces INTEGER NOT NULL CHECK (workspaces >= 0),
  previous JSONB NOT NULL CHECK (jsonb_typeof(previous) = 'object'),
  revised JSONB NOT NULL CHECK (jsonb_typeof(revised) = 'object'),
  FOREIGN KEY ("planId","priceId") REFERENCES "PlanPrice"("planId",id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  CHECK (previous <> revised OR "priceId" IS NOT NULL)
);
CREATE INDEX "CatalogRevision_planId_id_idx" ON "CatalogRevision" ("planId",id);
CREATE TRIGGER immutable_catalog_revision BEFORE UPDATE OR DELETE ON "CatalogRevision"
  FOR EACH ROW EXECUTE FUNCTION preserve_billing_record();
COMMIT;
