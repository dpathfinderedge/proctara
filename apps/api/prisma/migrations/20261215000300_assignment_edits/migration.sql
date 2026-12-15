ALTER TABLE "Assignment" ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0);
ALTER TABLE "AssignmentRecipient" ADD COLUMN "removedAt" TIMESTAMP(3);

CREATE TABLE "AssignmentChange" (
  id TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  "previousStart" TIMESTAMP(3) NOT NULL,
  "previousEnd" TIMESTAMP(3) NOT NULL,
  change JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId","assignmentId") REFERENCES "Assignment" ("organizationId",id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  UNIQUE ("assignmentId",revision)
);
