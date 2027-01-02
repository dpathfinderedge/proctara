CREATE TABLE "PlatformDefaults" (
  "revision" INTEGER PRIMARY KEY CHECK ("revision" > 0),
  "defaultDurationMinutes" INTEGER NOT NULL CHECK ("defaultDurationMinutes" BETWEEN 1 AND 1440),
  "defaultAttempts" INTEGER NOT NULL CHECK ("defaultAttempts" BETWEEN 1 AND 20),
  "defaultShuffle" BOOLEAN NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Match existing registration behavior. No tenant rows are rewritten.
INSERT INTO "PlatformDefaults" ("revision","defaultDurationMinutes","defaultAttempts","defaultShuffle")
VALUES (1,60,1,false);
