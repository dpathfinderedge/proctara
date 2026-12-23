BEGIN;
CREATE TABLE "AttemptGrade" (
  "attemptId" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "dueAt" TIMESTAMP(3),
  breakdown JSONB,
  "finalizedAt" TIMESTAMP(3),
  CONSTRAINT "AttemptGrade_organizationId_attemptId_fkey"
    FOREIGN KEY ("organizationId","attemptId") REFERENCES "ExamAttempt"("organizationId",id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  CHECK (("dueAt" IS NOT NULL AND breakdown IS NULL AND "finalizedAt" IS NULL)
      OR ("dueAt" IS NULL AND breakdown IS NOT NULL AND jsonb_typeof(breakdown) = 'object'))
);
CREATE UNIQUE INDEX "AttemptGrade_organizationId_attemptId_key"
  ON "AttemptGrade" ("organizationId","attemptId");
CREATE INDEX "AttemptGrade_dueAt_attemptId_idx" ON "AttemptGrade" ("dueAt","attemptId");

CREATE FUNCTION enqueue_attempt_grade() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "AttemptGrade" ("attemptId","organizationId","dueAt")
  VALUES (NEW.id,NEW."organizationId",NEW."gradingRequiredAt");
  RETURN NEW;
END;
$$;
CREATE TRIGGER enqueue_attempt_grade AFTER UPDATE OF "finishedAt" ON "ExamAttempt"
  FOR EACH ROW WHEN (OLD."finishedAt" IS NULL AND NEW."finishedAt" IS NOT NULL)
  EXECUTE FUNCTION enqueue_attempt_grade();
COMMIT;

-- Keep the trigger lock short. Concurrent submissions already have a row.
INSERT INTO "AttemptGrade" ("attemptId","organizationId","dueAt")
SELECT id,"organizationId","gradingRequiredAt" FROM "ExamAttempt"
WHERE "finishedAt" IS NOT NULL AND "gradingRequiredAt" IS NOT NULL
ON CONFLICT ("attemptId") DO NOTHING;
