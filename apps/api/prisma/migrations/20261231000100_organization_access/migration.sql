CREATE TYPE "OrganizationAccess" AS ENUM ('active', 'suspended', 'emergency');

ALTER TABLE "Organization"
    ADD COLUMN "access" "OrganizationAccess" NOT NULL DEFAULT 'active',
    ADD COLUMN "accessRevision" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "OrganizationAccessChange" (
    "organizationId" TEXT NOT NULL REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
    "revision" INTEGER NOT NULL CHECK ("revision" > 0),
    "actorId" TEXT NOT NULL,
    "access" "OrganizationAccess" NOT NULL,
    "reason" VARCHAR(500) NOT NULL CHECK (length(btrim("reason")) >= 5),
    "members" INTEGER NOT NULL CHECK ("members" >= 0),
    "attempts" INTEGER NOT NULL CHECK ("attempts" >= 0),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("organizationId", "revision"),
    CHECK ("access" <> 'suspended' OR "attempts" = 0)
);
