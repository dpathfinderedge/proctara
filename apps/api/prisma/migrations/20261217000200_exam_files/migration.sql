CREATE UNIQUE INDEX "ExamAttempt_organizationId_id_key" ON "ExamAttempt" ("organizationId",id);

ALTER TABLE "PrivateAsset"
  ADD COLUMN "attemptId" TEXT,
  ADD COLUMN "position" INTEGER,
  ADD COLUMN "fileName" TEXT,
  ADD CONSTRAINT "PrivateAsset_organizationId_attemptId_fkey"
    FOREIGN KEY ("organizationId","attemptId") REFERENCES "ExamAttempt" ("organizationId",id)
    ON DELETE RESTRICT ON UPDATE RESTRICT,
  DROP CONSTRAINT "PrivateAsset_purpose_check",
  DROP CONSTRAINT "PrivateAsset_contentType_check",
  ADD CONSTRAINT "PrivateAsset_contentType_check" CHECK (
    "contentType" IN ('image/png','image/jpeg') OR (purpose='answer' AND "contentType"='application/pdf')
  ),
  ADD CONSTRAINT "PrivateAsset_purpose_check" CHECK (
    (purpose='answer' AND "attemptId" IS NOT NULL AND "position" IS NOT NULL AND "position">=0
      AND "fileName" IS NOT NULL AND "draftId" IS NULL AND (NOT attached OR state='ready'))
    OR ("attemptId" IS NULL AND "position" IS NULL AND "fileName" IS NULL AND (
      (purpose IN ('logo','avatar') AND "draftId" IS NULL AND NOT attached)
      OR (purpose='question' AND ("draftId" IS NOT NULL OR state='deleted') AND (NOT attached OR state='ready'))
    ))
  );

CREATE INDEX "PrivateAsset_organizationId_attemptId_position_idx"
  ON "PrivateAsset" ("organizationId","attemptId","position");
