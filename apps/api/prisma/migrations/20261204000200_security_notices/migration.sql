-- Never copy authentication material into the audit or notification tables.
CREATE FUNCTION notify_password_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.password IS DISTINCT FROM NEW.password AND NEW."providerId" = 'credential' THEN
    INSERT INTO "AuditEvent" (id, "actorId", action, "targetId") VALUES
      (gen_random_uuid()::text, NEW."userId", 'identity.password.changed', NEW."userId");
    INSERT INTO "Notice" (id, "userId", message) VALUES
      (gen_random_uuid()::text, NEW."userId", 'Your account password was changed.');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER password_change_history AFTER UPDATE OF password ON "Account"
  FOR EACH ROW EXECUTE FUNCTION notify_password_change();

CREATE FUNCTION notify_second_factor_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."twoFactorEnabled" IS DISTINCT FROM NEW."twoFactorEnabled" THEN
    INSERT INTO "Notice" (id, "userId", message) VALUES
      (gen_random_uuid()::text, NEW.id, CASE WHEN NEW."twoFactorEnabled"
       THEN 'Two-factor authentication was enabled.' ELSE 'Two-factor authentication was disabled.' END);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER second_factor_notice AFTER UPDATE OF "twoFactorEnabled" ON "User"
  FOR EACH ROW EXECUTE FUNCTION notify_second_factor_change();
