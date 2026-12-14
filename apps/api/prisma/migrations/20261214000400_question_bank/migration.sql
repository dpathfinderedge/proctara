ALTER TABLE "Plan" ADD COLUMN "bankLimit" INTEGER CHECK ("bankLimit" >= 0),
 ADD COLUMN "bankImports" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "BankQuestion" (
  id TEXT PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "ownerId" TEXT NOT NULL,
  collection TEXT NOT NULL,
  topic TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('','easy','medium','hard')),
  prompt TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('choice','boolean','gap','written','file')),
  question JSONB NOT NULL CHECK (jsonb_typeof(question) = 'object' AND question ? 'type' AND question ? 'prompt'
    AND question->>'prompt' = prompt AND question->>'type' = type),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  "archivedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  FOREIGN KEY ("organizationId","ownerId") REFERENCES "Membership" ("organizationId",id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "BankQuestion_organizationId_ownerId_archivedAt_id_idx" ON "BankQuestion" ("organizationId","ownerId","archivedAt",id);
CREATE INDEX "BankQuestion_organizationId_ownerId_collection_archivedAt_idx" ON "BankQuestion" ("organizationId","ownerId",collection,"archivedAt");
CREATE INDEX "BankQuestion_organizationId_archivedAt_idx" ON "BankQuestion" ("organizationId","archivedAt");
