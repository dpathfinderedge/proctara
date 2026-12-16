CREATE TABLE "ExamAttempt" (
  "id" TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "assignmentId" TEXT NOT NULL,
  "membershipId" TEXT NOT NULL,
  "number" INTEGER NOT NULL CHECK ("number" > 0),
  "startedAt" TIMESTAMP(3) NOT NULL,
  "durationEnd" TIMESTAMP(3) NOT NULL,
  "deadline" TIMESTAMP(3) NOT NULL,
  "sessionId" TEXT NOT NULL,
  "clientId" TEXT NOT NULL,
  "sequence" JSONB NOT NULL,
  "answers" JSONB NOT NULL DEFAULT '{}',
  "position" INTEGER NOT NULL DEFAULT 0,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "finishedAt" TIMESTAMP(3),
  "outcome" TEXT,
  CHECK ("startedAt" < "deadline" AND "deadline" <= "durationEnd"),
  CHECK (("finishedAt" IS NULL) = ("outcome" IS NULL)),
  CHECK ("outcome" IN ('manual','expired','closed')),
  FOREIGN KEY ("organizationId","assignmentId","membershipId")
    REFERENCES "AssignmentRecipient" ("organizationId","assignmentId","membershipId")
    ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "ExamAttempt_assignmentId_membershipId_number_key"
  ON "ExamAttempt" ("assignmentId","membershipId","number");
CREATE UNIQUE INDEX "one_open_exam" ON "ExamAttempt" ("assignmentId","membershipId")
  WHERE "finishedAt" IS NULL;
CREATE INDEX "ExamAttempt_finishedAt_deadline_idx" ON "ExamAttempt" ("finishedAt","deadline");
