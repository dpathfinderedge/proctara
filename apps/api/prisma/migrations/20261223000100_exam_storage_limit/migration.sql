ALTER TABLE "ExamAttempt"
  ADD COLUMN "admissionStorageLimitBytes" BIGINT
  CHECK ("admissionStorageLimitBytes" >= -1);

-- Historical plan versions are unavailable. Preserve the current ceiling for
-- unfinished, unexpired attempts and leave completed attempts untouched.
UPDATE "ExamAttempt" AS a
SET "admissionStorageLimitBytes" = COALESCE(p."storageLimitBytes", -1)
FROM "Organization" AS o JOIN "Plan" AS p ON p.id = o."planId"
WHERE a."organizationId" = o.id AND a."finishedAt" IS NULL
  AND a.deadline > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
  AND a."admissionStorageLimitBytes" IS NULL;
