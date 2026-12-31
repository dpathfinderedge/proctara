-- Bound recent activity reads as exam history grows. Keep this outside a
-- transaction so exam admissions and saves can continue during the build.
CREATE INDEX CONCURRENTLY "ExamAttempt_startedAt_idx" ON "ExamAttempt" ("startedAt");
