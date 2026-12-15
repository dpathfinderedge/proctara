CREATE TABLE "Assignment" (
  id TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "startsAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3) NOT NULL,
  "attemptLimit" INTEGER NOT NULL CHECK ("attemptLimit" > 0),
  instructions TEXT NOT NULL,
  navigation TEXT NOT NULL CHECK (navigation IN ('free','forward')),
  security TEXT NOT NULL CHECK (security = 'standard'),
  release TEXT NOT NULL CHECK (release IN ('manual','immediate','scheduled')),
  "releaseAt" TIMESTAMP(3),
  "reviewHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  CHECK ("startsAt" < "endsAt"),
  CHECK ("closedAt" IS NULL OR "cancelledAt" IS NULL),
  CHECK ((release = 'scheduled') = ("releaseAt" IS NOT NULL) AND ("releaseAt" IS NULL OR "releaseAt" >= "endsAt")),
  UNIQUE ("organizationId",id),
  FOREIGN KEY ("organizationId","versionId") REFERENCES "AssessmentVersion" ("organizationId",id) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX "Assignment_organizationId_versionId_endsAt_idx" ON "Assignment" ("organizationId","versionId","endsAt");
CREATE TABLE "AssignmentRecipient" (
  "organizationId" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  PRIMARY KEY ("assignmentId","membershipId"),
  FOREIGN KEY ("organizationId","assignmentId") REFERENCES "Assignment" ("organizationId",id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY ("organizationId","membershipId") REFERENCES "Membership" ("organizationId",id) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX "AssignmentRecipient_organizationId_membershipId_assignmentId_idx" ON "AssignmentRecipient" ("organizationId","membershipId","assignmentId");
