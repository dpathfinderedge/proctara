CREATE TABLE "GradeRevision" (
  "attemptId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "actorId" TEXT NOT NULL,
  "reason" TEXT NOT NULL CHECK (length(trim("reason")) BETWEEN 1 AND 500),
  "changes" JSONB NOT NULL CHECK (jsonb_typeof("changes") = 'array'),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("attemptId", "revision"),
  FOREIGN KEY ("organizationId", "attemptId") REFERENCES "AttemptGrade"("organizationId", "attemptId") ON DELETE RESTRICT ON UPDATE RESTRICT
);
