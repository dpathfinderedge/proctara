ALTER TABLE "Assignment" ADD COLUMN "extendedUntil" TIMESTAMP(3),
  ADD CONSTRAINT "Assignment_extension_check" CHECK ("extendedUntil" IS NULL OR
    ("extendedUntil" > "endsAt" AND ("releaseAt" IS NULL OR "extendedUntil" <= "releaseAt")));

CREATE UNIQUE INDEX "recipient_tenant_key"
 ON "AssignmentRecipient" ("organizationId","assignmentId","membershipId");

CREATE TABLE "Accommodation" (
  id TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  "extraMinutes" INTEGER NOT NULL CHECK ("extraMinutes" >= 0),
  deadline TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId","assignmentId","membershipId") REFERENCES
    "AssignmentRecipient" ("organizationId","assignmentId","membershipId") ON DELETE RESTRICT ON UPDATE RESTRICT,
  UNIQUE ("assignmentId","membershipId",revision)
);
