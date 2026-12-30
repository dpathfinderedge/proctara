BEGIN;

ALTER TABLE "Plan"
  ADD COLUMN "enterpriseOwnerId" TEXT REFERENCES "Organization"(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT "Plan_private_terms" CHECK (
    "enterpriseOwnerId" IS NULL OR (tier IS NULL AND NOT proposed)
  );
CREATE INDEX "Plan_enterpriseOwnerId_idx" ON "Plan" ("enterpriseOwnerId");

-- A negotiated plan is an immutable revision. Never convert an existing
-- shared plan into a private one, even if it currently has no assignments.
CREATE TRIGGER retain_enterprise_terms BEFORE UPDATE ON "Plan"
  FOR EACH ROW WHEN (OLD."enterpriseOwnerId" IS NOT NULL OR NEW."enterpriseOwnerId" IS NOT NULL)
  EXECUTE FUNCTION preserve_billing_record();
CREATE TRIGGER retain_enterprise_history BEFORE DELETE ON "Plan"
  FOR EACH ROW WHEN (OLD."enterpriseOwnerId" IS NOT NULL)
  EXECUTE FUNCTION preserve_billing_record();

CREATE FUNCTION check_enterprise_owner() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE owner_id TEXT;
BEGIN
  SELECT "enterpriseOwnerId" INTO STRICT owner_id FROM "Plan" WHERE id=NEW."planId" FOR SHARE;
  IF owner_id IS NOT NULL AND (owner_id <> NEW.id OR NEW."subscriptionState" IS NOT NULL)
  THEN RAISE EXCEPTION 'Private terms require their original workspace and manual billing'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER enforce_enterprise_owner BEFORE INSERT OR UPDATE OF id,"planId","subscriptionState" ON "Organization"
  FOR EACH ROW EXECUTE FUNCTION check_enterprise_owner();

COMMIT;
