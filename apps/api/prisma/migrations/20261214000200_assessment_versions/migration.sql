CREATE TABLE "AssessmentVersion" (
  id TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "draftId" TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number > 0),
  revision INTEGER NOT NULL CHECK (revision > 0),
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  settings JSONB NOT NULL CHECK (jsonb_typeof(settings) = 'object'),
  questions JSONB NOT NULL CHECK (jsonb_typeof(questions) = 'array'),
  "questionCount" INTEGER NOT NULL CHECK ("questionCount" > 0 AND "questionCount" = jsonb_array_length(questions)),
  "totalMarks" DOUBLE PRECISION NOT NULL CHECK ("totalMarks" > 0 AND "totalMarks" < 'Infinity'::float8),
  FOREIGN KEY ("organizationId", "draftId") REFERENCES "AssessmentDraft" ("organizationId", id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  UNIQUE ("organizationId", id),
  UNIQUE ("draftId", number),
  UNIQUE ("draftId", revision)
);

CREATE FUNCTION prevent_version_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Published versions are immutable';
END;
$$;
CREATE TRIGGER immutable_version BEFORE UPDATE OR DELETE ON "AssessmentVersion"
FOR EACH ROW EXECUTE FUNCTION prevent_version_change();

ALTER TABLE "PrivateAsset" ADD COLUMN published BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT published_question_image CHECK (NOT published OR (purpose = 'question' AND state = 'ready' AND attached));

-- Pin the original validated object even after its last draft reference is removed.
CREATE TRIGGER retain_published_image BEFORE UPDATE OF published, id, "draftId", "ownerId", "organizationId", purpose, state OR DELETE ON "PrivateAsset"
FOR EACH ROW WHEN (OLD.published) EXECUTE FUNCTION prevent_version_change();
