CREATE UNIQUE INDEX "AssessmentDraft_organizationId_id_key" ON "AssessmentDraft" ("organizationId", id);

ALTER TABLE "PrivateAsset"
  DROP CONSTRAINT "PrivateAsset_purpose_check",
  ADD COLUMN "draftId" TEXT,
  ADD COLUMN attached BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "PrivateAsset_purpose_check" CHECK (
    (purpose IN ('logo','avatar') AND "draftId" IS NULL AND NOT attached)
    OR (purpose = 'question' AND ("draftId" IS NOT NULL OR state = 'deleted')
        AND (NOT attached OR state = 'ready'))
  ),
  ADD CONSTRAINT "PrivateAsset_organizationId_draftId_fkey"
    FOREIGN KEY ("organizationId", "draftId") REFERENCES "AssessmentDraft" ("organizationId", id)
    ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "PrivateAsset_organizationId_draftId_idx" ON "PrivateAsset" ("organizationId", "draftId");
