-- The assigned instructor owns the alert. Existing signals start unread.
ALTER TABLE "BrowserSignal" ADD COLUMN "readAt" TIMESTAMP(3);
