ALTER TABLE "ExamAttempt"
  ADD COLUMN "gradingRequiredAt" TIMESTAMP(3),
  ADD COLUMN "receiptDueAt" TIMESTAMP(3);

-- Existing submissions also need grading. Do not send retrospective receipts.
UPDATE "ExamAttempt" SET "gradingRequiredAt" = "finishedAt"
  WHERE "finishedAt" IS NOT NULL;

ALTER TABLE "ExamAttempt" ADD CONSTRAINT "attempt_handoff_requires_submission"
  CHECK ("finishedAt" IS NOT NULL OR ("gradingRequiredAt" IS NULL AND "receiptDueAt" IS NULL));

-- One transition for all finalizers, including any older workers still draining.
CREATE FUNCTION queue_attempt_submission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."gradingRequiredAt" := NEW."finishedAt";
  NEW."receiptDueAt" := NEW."finishedAt";
  RETURN NEW;
END;
$$;
CREATE TRIGGER queue_attempt_submission
  BEFORE UPDATE OF "finishedAt" ON "ExamAttempt"
  FOR EACH ROW WHEN (OLD."finishedAt" IS NULL AND NEW."finishedAt" IS NOT NULL)
  EXECUTE FUNCTION queue_attempt_submission();

CREATE INDEX "ExamAttempt_gradingRequiredAt_id_idx" ON "ExamAttempt" ("gradingRequiredAt", id);
CREATE INDEX "ExamAttempt_receiptDueAt_id_idx" ON "ExamAttempt" ("receiptDueAt", id);
