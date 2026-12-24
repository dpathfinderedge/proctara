ALTER TABLE "AttemptGrade"
  ADD COLUMN "answerReview" BOOLEAN NOT NULL DEFAULT false,
  ADD CONSTRAINT "review_requires_release" CHECK (NOT "answerReview" OR "releasedAt" IS NOT NULL);
