CREATE TABLE "ReportExport" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "role" "OrgRole" NOT NULL,
  "requestKey" TEXT NOT NULL,
  "input" JSONB NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'queued',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "issue" TEXT,
  "monitor" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dueAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ReportExport_membership_fkey" FOREIGN KEY ("organizationId", "membershipId")
    REFERENCES "Membership" ("organizationId","id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK ("role" IN ('admin','instructor')),
  CHECK ("attempts" BETWEEN 0 AND 3),
  CHECK ("state" IN ('queued','processing','ready','failed')),
  CHECK ("expiresAt" > "createdAt")
);
CREATE UNIQUE INDEX "ReportExport_membershipId_requestKey_key" ON "ReportExport" ("membershipId","requestKey");
CREATE INDEX "ReportExport_dueAt_id_idx" ON "ReportExport" ("dueAt","id");
CREATE INDEX "ReportExport_membershipId_createdAt_idx" ON "ReportExport" ("membershipId","createdAt");
