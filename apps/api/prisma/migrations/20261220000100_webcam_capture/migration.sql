BEGIN;
ALTER TABLE "ExamAttempt"
  ADD COLUMN "captureIntervalSeconds" INTEGER NOT NULL DEFAULT 60 CHECK ("captureIntervalSeconds" BETWEEN 30 AND 600),
  ADD COLUMN "retentionHours" INTEGER NOT NULL DEFAULT 24 CHECK ("retentionHours" BETWEEN 1 AND 168);
ALTER TABLE "BrowserSignal" DROP CONSTRAINT "BrowserSignal_kind_check",
  ADD CONSTRAINT "BrowserSignal_kind_check" CHECK (kind IN ('hidden','blur','fullscreenExit','connectionGap','takeover','snapshot','cameraInterrupted'));
COMMIT;
