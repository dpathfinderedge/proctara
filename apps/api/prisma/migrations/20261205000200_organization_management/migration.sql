ALTER TABLE "Plan" ADD COLUMN "cohortLimit" INTEGER, ADD COLUMN "storageLimitBytes" BIGINT;
ALTER TABLE "Plan" ADD CHECK ("cohortLimit" IS NULL OR "cohortLimit" >= 0), ADD CHECK ("storageLimitBytes" IS NULL OR "storageLimitBytes" >= 0);
ALTER TABLE "Organization"
 ADD COLUMN "contactEmail" TEXT NOT NULL DEFAULT '',
 ADD COLUMN description TEXT NOT NULL DEFAULT '',
 ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC',
 ADD COLUMN "dateFormat" TEXT NOT NULL DEFAULT 'iso',
 ADD COLUMN "defaultDurationMinutes" INTEGER NOT NULL DEFAULT 60,
 ADD COLUMN "defaultAttempts" INTEGER NOT NULL DEFAULT 1,
 ADD COLUMN "defaultShuffle" BOOLEAN NOT NULL DEFAULT false,
 ADD COLUMN "defaultReleasePolicy" TEXT NOT NULL DEFAULT 'manual',
 ADD COLUMN "cohortNotices" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Organization"
 ADD CHECK ("defaultDurationMinutes" BETWEEN 1 AND 1440),
 ADD CHECK ("defaultAttempts" BETWEEN 1 AND 20),
 ADD CHECK ("dateFormat" IN ('iso','day-first','month-first')),
 ADD CHECK ("defaultReleasePolicy" IN ('manual','immediate','scheduled'));
CREATE UNIQUE INDEX "Membership_organizationId_id_key" ON "Membership" ("organizationId", id);
CREATE TABLE "Cohort" (
 id TEXT PRIMARY KEY, "organizationId" TEXT NOT NULL REFERENCES "Organization"(id),
 name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', "archivedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 UNIQUE ("organizationId", id)
);
CREATE INDEX "Cohort_organizationId_archivedAt_id_idx" ON "Cohort" ("organizationId", "archivedAt", id);
CREATE TABLE "CohortMember" (
 "organizationId" TEXT NOT NULL, "cohortId" TEXT NOT NULL, "membershipId" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY ("cohortId","membershipId"),
 FOREIGN KEY ("organizationId","cohortId") REFERENCES "Cohort"("organizationId",id),
 FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership"("organizationId",id)
);
CREATE INDEX "CohortMember_organizationId_membershipId_idx" ON "CohortMember"("organizationId","membershipId");
