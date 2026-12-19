BEGIN;
ALTER TABLE "Assignment"
  DROP CONSTRAINT "Assignment_security_policy",
  ADD CONSTRAINT "Assignment_security_policy" CHECK (
    (security = 'standard' AND cardinality("browserControls") = 0)
    OR (security IN ('browser','webcam') AND cardinality("browserControls") BETWEEN 1 AND 3
      AND "browserControls" <@ ARRAY['focus','fullscreen','clipboard']::text[])
  );
ALTER TABLE "AssignmentRecipient" ADD COLUMN "cameraAlternative" TEXT
  CHECK ("cameraAlternative" IN ('requested','approved','declined'));

-- No policy changes after admission, including reattempts.
CREATE FUNCTION preserve_camera_alternative() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."cameraAlternative" IS DISTINCT FROM OLD."cameraAlternative" AND (
    OLD."cameraAlternative" IN ('approved','declined') OR
    EXISTS (SELECT 1 FROM "ExamAttempt" WHERE "assignmentId"=OLD."assignmentId"
      AND "membershipId"=OLD."membershipId")
  ) THEN RAISE EXCEPTION 'Camera alternative is fixed'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pin_camera_alternative BEFORE UPDATE OF "cameraAlternative" ON "AssignmentRecipient"
FOR EACH ROW EXECUTE FUNCTION preserve_camera_alternative();
COMMIT;
