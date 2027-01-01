-- Read recent entries for each allowed action in stable timestamp and ID
-- order. Keep the concurrent build outside a transaction so writes continue.
CREATE INDEX CONCURRENTLY "AuditEvent_action_createdAt_id_idx"
  ON "AuditEvent" ("action", "createdAt", "id");
