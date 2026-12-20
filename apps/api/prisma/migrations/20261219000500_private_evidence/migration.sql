BEGIN;
ALTER TABLE "ExamAttempt" ADD COLUMN "evidenceEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BrowserSignal" DROP CONSTRAINT "BrowserSignal_kind_check",
  ADD CONSTRAINT "BrowserSignal_kind_check" CHECK (kind IN ('hidden','blur','fullscreenExit','connectionGap','takeover','snapshot'));
CREATE UNIQUE INDEX "BrowserSignal_attemptId_id_key" ON "BrowserSignal" ("attemptId",id);

ALTER TABLE "PrivateAsset"
  ADD COLUMN "evidenceSignalId" TEXT,
  ADD CONSTRAINT "PrivateAsset_attemptId_evidenceSignalId_fkey"
    FOREIGN KEY ("attemptId","evidenceSignalId") REFERENCES "BrowserSignal" ("attemptId",id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  ADD CONSTRAINT evidence_link CHECK (
    ("evidenceSignalId" IS NOT NULL) = (purpose='evidence' AND state='ready')
  ),
  DROP CONSTRAINT "PrivateAsset_purpose_check",
  ADD CONSTRAINT "PrivateAsset_purpose_check" CHECK (
    (purpose='evidence' AND "attemptId" IS NOT NULL AND "position" IS NULL
      AND "fileName" IS NULL AND "draftId" IS NULL AND "sourceId" IS NULL
      AND NOT attached AND NOT published AND "uploadBytes" BETWEEN 1 AND 1048576)
    OR (purpose='answer' AND "attemptId" IS NOT NULL AND "position" IS NOT NULL AND "position">=0
      AND "fileName" IS NOT NULL AND "draftId" IS NULL AND (NOT attached OR state='ready'))
    OR ("attemptId" IS NULL AND "position" IS NULL AND "fileName" IS NULL AND (
      (purpose IN ('logo','avatar') AND "draftId" IS NULL AND NOT attached)
      OR (purpose='question' AND ("draftId" IS NOT NULL OR state='deleted') AND (NOT attached OR state='ready'))
    ))
  );

CREATE UNIQUE INDEX "PrivateAsset_attemptId_evidenceSignalId_key"
  ON "PrivateAsset" ("attemptId","evidenceSignalId");
COMMIT;
