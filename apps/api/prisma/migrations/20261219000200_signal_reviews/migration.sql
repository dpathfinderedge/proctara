BEGIN;
CREATE UNIQUE INDEX "BrowserSignal_organizationId_id_key" ON "BrowserSignal" ("organizationId", id);
CREATE TABLE "SignalReview" (
  id TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "signalId" TEXT NOT NULL,
  "reviewerId" TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  decision TEXT NOT NULL CHECK (decision IN ('followUp', 'technical', 'cleared')),
  note TEXT NOT NULL CHECK (char_length(btrim(note)) BETWEEN 1 AND 1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("organizationId","signalId") REFERENCES "BrowserSignal" ("organizationId",id)
    ON UPDATE RESTRICT ON DELETE CASCADE,
  FOREIGN KEY ("organizationId","reviewerId") REFERENCES "Membership" ("organizationId",id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "SignalReview_signalId_revision_key" ON "SignalReview" ("signalId",revision);
COMMIT;
