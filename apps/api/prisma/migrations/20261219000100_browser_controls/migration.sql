BEGIN;
ALTER TABLE "Assignment"
  ADD COLUMN "browserControls" TEXT[] NOT NULL DEFAULT '{}',
  DROP CONSTRAINT "Assignment_security_check",
  ADD CONSTRAINT "Assignment_security_policy" CHECK (
    (security = 'standard' AND cardinality("browserControls") = 0)
    OR (security = 'browser' AND cardinality("browserControls") BETWEEN 1 AND 3
      AND "browserControls" <@ ARRAY['focus','fullscreen','clipboard']::text[])
  );
CREATE FUNCTION preserve_exam_controls() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.security IS DISTINCT FROM OLD.security OR NEW."browserControls" IS DISTINCT FROM OLD."browserControls" THEN
    RAISE EXCEPTION 'Scheduled exam controls cannot change';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pin_exam_controls BEFORE UPDATE OF security,"browserControls" ON "Assignment"
FOR EACH ROW EXECUTE FUNCTION preserve_exam_controls();
ALTER TABLE "ExamAttempt" ADD COLUMN "lastContactAt" TIMESTAMP(3);
CREATE TABLE "BrowserSignal" (
  id TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('hidden','blur','fullscreenExit','connectionGap','takeover')),
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId","attemptId") REFERENCES "ExamAttempt" ("organizationId",id)
    ON UPDATE RESTRICT ON DELETE CASCADE
);
CREATE INDEX "BrowserSignal_attemptId_recordedAt_idx" ON "BrowserSignal" ("attemptId","recordedAt");
COMMIT;
