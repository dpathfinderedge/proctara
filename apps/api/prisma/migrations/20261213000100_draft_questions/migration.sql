ALTER TABLE "AssessmentDraft"
  ADD COLUMN "questions" JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT "AssessmentDraft_questions_array" CHECK (jsonb_typeof("questions") = 'array');
