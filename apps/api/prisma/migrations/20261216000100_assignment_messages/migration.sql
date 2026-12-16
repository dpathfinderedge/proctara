ALTER TABLE "Assignment" ADD COLUMN "reminderMinutes" INTEGER NOT NULL DEFAULT 0
  CHECK ("reminderMinutes" IN (0,15,60,1440));

CREATE TABLE "AssignmentMessage" (
  id TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('assigned','changed','timing','removed','closed','cancelled','start','deadline')),
  "dueAt" TIMESTAMP(3) NOT NULL,
  "processedAt" TIMESTAMP(3),
  FOREIGN KEY ("organizationId","assignmentId","membershipId")
    REFERENCES "AssignmentRecipient" ("organizationId","assignmentId","membershipId")
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  UNIQUE ("assignmentId","membershipId",kind)
);
CREATE INDEX "AssignmentMessage_processedAt_dueAt_idx" ON "AssignmentMessage" ("processedAt","dueAt");
