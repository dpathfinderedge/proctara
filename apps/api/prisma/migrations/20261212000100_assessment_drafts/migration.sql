ALTER TABLE "Plan" ADD COLUMN "assessmentLimit" INTEGER CHECK ("assessmentLimit" >= 0);

CREATE TABLE "AssessmentDraft" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  "title" TEXT NOT NULL CHECK (length(trim("title")) BETWEEN 1 AND 160),
  "instructions" TEXT NOT NULL DEFAULT '',
  "durationMinutes" INTEGER NOT NULL CHECK ("durationMinutes" BETWEEN 1 AND 1440),
  "shuffleQuestions" BOOLEAN NOT NULL,
  "shuffleOptions" BOOLEAN NOT NULL,
  "passingPercent" INTEGER CHECK ("passingPercent" BETWEEN 0 AND 100),
  "revision" INTEGER NOT NULL DEFAULT 1 CHECK ("revision" > 0),
  "archivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AssessmentDraft_organizationId_ownerId_fkey"
    FOREIGN KEY ("organizationId", "ownerId") REFERENCES "Membership"("organizationId", "id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "AssessmentDraft_organizationId_ownerId_archivedAt_id_idx"
  ON "AssessmentDraft"("organizationId", "ownerId", "archivedAt", "id");
CREATE INDEX "AssessmentDraft_organizationId_archivedAt_idx"
  ON "AssessmentDraft"("organizationId", "archivedAt");
