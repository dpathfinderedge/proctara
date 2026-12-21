-- Keep writes available while building the tenant-scoped attempt lookup.
-- PostgreSQL requires this statement to run outside a transaction.
CREATE INDEX CONCURRENTLY "BrowserSignal_organizationId_attemptId_idx"
  ON "BrowserSignal" ("organizationId", "attemptId");
