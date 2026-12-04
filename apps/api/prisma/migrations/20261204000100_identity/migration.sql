CREATE TYPE "OrgRole" AS ENUM ('admin', 'instructor', 'learner');

CREATE TABLE "User" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "emailVerified" BOOLEAN NOT NULL DEFAULT false,
  "image" TEXT,
  "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false,
  "disabled" BOOLEAN NOT NULL DEFAULT false,
  "optionalNotices" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "Session" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "activeOrganizationId" TEXT,
  "secondFactorVerified" BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE "Account" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" TIMESTAMP(3),
  "refreshTokenExpiresAt" TIMESTAMP(3),
  "scope" TEXT,
  "password" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "Verification" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);

CREATE TABLE "TwoFactor" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "secret" TEXT NOT NULL,
  "backupCodes" TEXT NOT NULL,
  "verified" BOOLEAN NOT NULL DEFAULT false,
  "failedVerificationCount" INTEGER NOT NULL DEFAULT 0,
  "lockedUntil" TIMESTAMP(3)
);

CREATE TABLE "RateLimit" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "key" TEXT NOT NULL UNIQUE,
  "count" INTEGER NOT NULL,
  "lastRequest" BIGINT NOT NULL
);

CREATE TABLE "Plan" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "memberLimit" INTEGER
);

CREATE TABLE "Organization" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "registrationKey" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "planId" TEXT NOT NULL DEFAULT 'free',
  "requireAdminMfa" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Membership" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "role" "OrgRole" NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "PlatformPrivilege" (
  "userId" TEXT NOT NULL PRIMARY KEY,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Invitation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "organizationId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" "OrgRole" NOT NULL,
  "digest" TEXT NOT NULL UNIQUE,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "closedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "AuditEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "actorId" TEXT,
  "organizationId" TEXT,
  "action" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Notice" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "MailDelivery" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "payload" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE "Session" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "Session_userId_idx" ON "Session" ("userId");
ALTER TABLE "Account" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Account_providerId_accountId_key" ON "Account" ("providerId", "accountId");
CREATE INDEX "Account_userId_idx" ON "Account" ("userId");
CREATE INDEX "Verification_identifier_idx" ON "Verification" ("identifier");
ALTER TABLE "TwoFactor" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "TwoFactor_userId_idx" ON "TwoFactor" ("userId");
ALTER TABLE "Organization" ADD FOREIGN KEY ("planId") REFERENCES "Plan" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Organization_createdBy_registrationKey_key" ON "Organization" ("createdBy", "registrationKey");
ALTER TABLE "Membership" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Membership" ADD FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Membership_organizationId_userId_key" ON "Membership" ("organizationId", "userId");
CREATE INDEX "Membership_userId_active_idx" ON "Membership" ("userId", "active");
ALTER TABLE "PlatformPrivilege" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Invitation" ADD FOREIGN KEY ("organizationId") REFERENCES "Organization" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Invitation_organizationId_createdAt_idx" ON "Invitation" ("organizationId", "createdAt");
CREATE INDEX "AuditEvent_organizationId_createdAt_idx" ON "AuditEvent" ("organizationId", "createdAt");
ALTER TABLE "Notice" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "Notice_userId_createdAt_idx" ON "Notice" ("userId", "createdAt");
CREATE INDEX "MailDelivery_availableAt_idx" ON "MailDelivery" ("availableAt");
ALTER TABLE "User" ADD CONSTRAINT "normalized_email" CHECK ("email" = lower(btrim("email")));
ALTER TABLE "Plan" ADD CHECK ("memberLimit" IS NULL OR "memberLimit" >= 1);
CREATE UNIQUE INDEX "one_pending_invitation" ON "Invitation" ("organizationId", "email") WHERE "closedAt" IS NULL;
INSERT INTO "Plan" ("id") VALUES ('free');

-- Provider-owned writes must have the same durable audit trail as tenant commands.
CREATE FUNCTION audit_identity_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_name text;
BEGIN
  IF TG_TABLE_NAME = 'Session' THEN
    IF TG_OP = 'INSERT' THEN
      INSERT INTO "AuditEvent" (id, "actorId", action, "targetId") VALUES
        (gen_random_uuid()::text, NEW."userId", 'session.created', NEW.id);
      RETURN NEW;
    END IF;
    INSERT INTO "AuditEvent" (id, "actorId", action, "targetId") VALUES
      (gen_random_uuid()::text, OLD."userId", 'session.ended', OLD.id);
    RETURN OLD;
  END IF;
  IF NEW."twoFactorEnabled" IS DISTINCT FROM OLD."twoFactorEnabled" THEN
    event_name := 'identity.second_factor.changed';
    UPDATE "Session" SET "secondFactorVerified" = false WHERE "userId" = NEW.id;
  ELSIF NEW.disabled IS DISTINCT FROM OLD.disabled THEN
    event_name := 'identity.status.changed';
    IF NEW.disabled THEN DELETE FROM "Session" WHERE "userId" = NEW.id; END IF;
  ELSIF NEW."emailVerified" IS DISTINCT FROM OLD."emailVerified" THEN
    event_name := 'identity.verification.changed';
  ELSE RETURN NEW;
  END IF;
  INSERT INTO "AuditEvent" (id, "actorId", action, "targetId") VALUES
    (gen_random_uuid()::text, NEW.id, event_name, NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER session_history AFTER INSERT OR DELETE ON "Session"
  FOR EACH ROW EXECUTE FUNCTION audit_identity_change();
CREATE TRIGGER identity_history AFTER UPDATE ON "User"
  FOR EACH ROW EXECUTE FUNCTION audit_identity_change();
