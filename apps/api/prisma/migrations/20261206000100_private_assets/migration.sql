CREATE TABLE "PrivateAsset" (
 id TEXT PRIMARY KEY,
 "organizationId" TEXT NOT NULL REFERENCES "Organization"(id),
 "ownerId" TEXT NOT NULL REFERENCES "User"(id),
 purpose TEXT NOT NULL CHECK (purpose IN ('logo','avatar')),
 "contentType" TEXT NOT NULL CHECK ("contentType" IN ('image/png','image/jpeg')),
 bytes INTEGER NOT NULL CHECK (bytes BETWEEN 1 AND 5242880),
 "uploadBytes" INTEGER NOT NULL CHECK ("uploadBytes" BETWEEN 1 AND 5242880),
 state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','scanning','ready','rejected','deleted')),
 "quarantineCleaned" BOOLEAN NOT NULL DEFAULT false,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "expiresAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "PrivateAsset_organizationId_state_idx" ON "PrivateAsset"("organizationId",state);
CREATE INDEX "PrivateAsset_state_expiresAt_idx" ON "PrivateAsset"(state,"expiresAt");
