BEGIN;

-- The assigned Plan remains the sole entitlement source for all existing guards.
CREATE TYPE "CatalogTier" AS ENUM ('free','starter','professional','enterprise');
CREATE TYPE "BillingInterval" AS ENUM ('monthly','annual');
CREATE TYPE "SubscriptionState" AS ENUM ('trial','active','pastDue','cancelling','expired');
ALTER TABLE "Plan" ADD COLUMN "tier" "CatalogTier",
  ADD COLUMN "proposed" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "Plan_tier_key" ON "Plan" ("tier");
UPDATE "Plan" SET "tier"='free' WHERE id='free';
ALTER TABLE "Plan" ADD CONSTRAINT "Plan_free_tier" CHECK (
  (id='free' AND "tier" IS NOT DISTINCT FROM 'free' AND NOT proposed) OR
  (id<>'free' AND "tier" IS DISTINCT FROM 'free')
);

-- Draft packaging only. No prices, quotas or access grants come from these rows.
INSERT INTO "Plan" (id,tier,proposed,"bankImports",capabilities) VALUES
  ('proposal-starter','starter',true,false,ARRAY['cohortManagement','browserProctoring','reportExports']),
  ('proposal-professional','professional',true,true,ARRAY['cohortManagement','browserProctoring','webcamProctoring','reportExports']),
  ('proposal-enterprise','enterprise',true,true,ARRAY['cohortManagement','browserProctoring','webcamProctoring','reportExports']);

CREATE TABLE "PlanPrice" (
  id TEXT PRIMARY KEY,
  "planId" TEXT NOT NULL REFERENCES "Plan"(id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  cadence "BillingInterval" NOT NULL,
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  "amountMinor" BIGINT NOT NULL CHECK ("amountMinor">0),
  "minorDigits" INTEGER NOT NULL CHECK ("minorDigits" BETWEEN 0 AND 3),
  "effectiveAt" TIMESTAMP(3) NOT NULL,
  CHECK ("planId"<>'free'),
  UNIQUE ("planId",id),
  UNIQUE ("planId",cadence,"effectiveAt")
);

-- Null contract fields preserve permanent Free and existing manual assignments.
ALTER TABLE "Organization"
  ADD COLUMN "subscriptionState" "SubscriptionState",
  ADD COLUMN "priceId" TEXT,
  ADD COLUMN "periodEnd" TIMESTAMP(3),
  ADD CONSTRAINT "Organization_planId_priceId_fkey" FOREIGN KEY ("planId","priceId")
    REFERENCES "PlanPrice"("planId",id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD CONSTRAINT "Organization_subscription_terms" CHECK (
    CASE
      WHEN "subscriptionState" IS NULL THEN "priceId" IS NULL AND "periodEnd" IS NULL
      WHEN "subscriptionState"='expired' THEN "planId"='free' AND "priceId" IS NULL AND "periodEnd" IS NULL
      WHEN "subscriptionState"='trial' THEN "planId"<>'free' AND "priceId" IS NULL AND "periodEnd" IS NOT NULL
      ELSE "planId"<>'free' AND "priceId" IS NOT NULL AND "periodEnd" IS NOT NULL
    END
  );

CREATE TABLE "SubscriptionChange" (
  id BIGSERIAL PRIMARY KEY,
  "organizationId" TEXT NOT NULL REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  baseline BOOLEAN NOT NULL DEFAULT false,
  "planId" TEXT NOT NULL,
  tier "CatalogTier",
  state "SubscriptionState",
  "priceId" TEXT,
  "periodEnd" TIMESTAMP(3),
  FOREIGN KEY ("planId","priceId") REFERENCES "PlanPrice"("planId",id) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX "SubscriptionChange_organizationId_id_idx" ON "SubscriptionChange" ("organizationId",id);

-- Record today's observation. The old schema cannot establish when earlier changes happened.
INSERT INTO "SubscriptionChange" ("organizationId","planId",tier,baseline)
  SELECT o.id,o."planId",p.tier,true FROM "Organization" o JOIN "Plan" p ON p.id=o."planId";

CREATE FUNCTION record_subscription_change() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE selected "Plan"%ROWTYPE;
BEGIN
  IF TG_OP='UPDATE' AND
    (OLD."planId",OLD."subscriptionState",OLD."priceId",OLD."periodEnd") IS NOT DISTINCT FROM
    (NEW."planId",NEW."subscriptionState",NEW."priceId",NEW."periodEnd")
  THEN RETURN NEW; END IF;
  SELECT * INTO STRICT selected FROM "Plan" WHERE id=NEW."planId" FOR SHARE;
  IF selected.proposed THEN RAISE EXCEPTION 'Proposed plans cannot be assigned'; END IF;
  INSERT INTO "SubscriptionChange" ("organizationId","planId",tier,state,"priceId","periodEnd","recordedAt")
    VALUES (NEW.id,NEW."planId",selected.tier,NEW."subscriptionState",NEW."priceId",NEW."periodEnd",clock_timestamp() AT TIME ZONE 'UTC');
  RETURN NEW;
END $$;
CREATE TRIGGER subscription_history AFTER INSERT OR UPDATE OF "planId","subscriptionState","priceId","periodEnd"
  ON "Organization" FOR EACH ROW EXECUTE FUNCTION record_subscription_change();

CREATE FUNCTION preserve_billing_record() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Billing records are append only';
END $$;
CREATE TRIGGER immutable_price BEFORE UPDATE OR DELETE ON "PlanPrice"
  FOR EACH ROW EXECUTE FUNCTION preserve_billing_record();
CREATE TRIGGER immutable_subscription_history BEFORE UPDATE OR DELETE ON "SubscriptionChange"
  FOR EACH ROW EXECUTE FUNCTION preserve_billing_record();
COMMIT;
