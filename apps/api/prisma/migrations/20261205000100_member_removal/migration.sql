ALTER TABLE "Membership" ADD COLUMN "removedAt" TIMESTAMP(3);
ALTER TABLE "Membership" ADD CONSTRAINT "removed_membership_inactive" CHECK ("removedAt" IS NULL OR active = false);
CREATE INDEX "Membership_organizationId_id_idx" ON "Membership" ("organizationId", id);
