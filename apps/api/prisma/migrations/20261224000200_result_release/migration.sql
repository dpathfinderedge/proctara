ALTER TABLE "AttemptGrade"
  ADD COLUMN "releasedAt" TIMESTAMP(3),
  ADD COLUMN "releaseDueAt" TIMESTAMP(3),
  ADD COLUMN "resultMailDueAt" TIMESTAMP(3),
  ADD COLUMN "correction" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "release_requires_grade" CHECK (
    ("releasedAt" IS NULL OR ("finalizedAt" IS NOT NULL AND "releaseDueAt" IS NULL))
    AND ("releaseDueAt" IS NULL OR "finalizedAt" IS NOT NULL)
    AND ("resultMailDueAt" IS NULL OR "releasedAt" IS NOT NULL)
  );
CREATE INDEX "AttemptGrade_releaseDueAt_attemptId_idx" ON "AttemptGrade" ("releaseDueAt","attemptId");
CREATE INDEX "AttemptGrade_resultMailDueAt_attemptId_idx" ON "AttemptGrade" ("resultMailDueAt","attemptId");

-- Reconcile already graded automatic results through the same audited worker.
UPDATE "AttemptGrade" g SET "releaseDueAt" =
  CASE WHEN a.release = 'scheduled' THEN a."releaseAt" ELSE g."finalizedAt" END
FROM "ExamAttempt" e JOIN "Assignment" a ON a.id=e."assignmentId" AND a."organizationId"=e."organizationId"
WHERE e.id=g."attemptId" AND e."organizationId"=g."organizationId"
AND g."finalizedAt" IS NOT NULL AND a.release IN ('immediate','scheduled');
