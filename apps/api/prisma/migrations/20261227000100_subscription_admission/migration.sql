BEGIN;
-- All existing plans keep their previous admission behavior.
ALTER TABLE "Plan" ADD COLUMN "concurrentAttemptLimit" INTEGER CHECK ("concurrentAttemptLimit" >= 0);
CREATE INDEX "ExamAttempt_organizationId_finishedAt_deadline_idx"
  ON "ExamAttempt" ("organizationId","finishedAt","deadline");
CREATE INDEX "Organization_periodEnd_id_idx" ON "Organization" ("periodEnd","id");

-- The immutable change is the durable event. The cursor tracks notification fan-out.
CREATE TABLE "SubscriptionDispatch" (
  "changeId" BIGINT PRIMARY KEY REFERENCES "SubscriptionChange"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
  "afterMember" TEXT,
  "dueAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "SubscriptionDispatch_dueAt_changeId_idx" ON "SubscriptionDispatch" ("dueAt","changeId");
COMMIT;
