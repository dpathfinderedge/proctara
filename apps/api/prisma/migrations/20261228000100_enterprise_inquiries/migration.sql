CREATE TYPE "InquiryState" AS ENUM ('queued', 'accepted', 'failed');

CREATE TABLE "EnterpriseInquiry" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "deliveryId" TEXT,
    "state" "InquiryState" NOT NULL DEFAULT 'queued',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EnterpriseInquiry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "EnterpriseInquiry_organizationId_memberId_fkey"
        FOREIGN KEY ("organizationId", "memberId") REFERENCES "Membership" ("organizationId", "id")
        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT "EnterpriseInquiry_deliveryId_fkey"
        FOREIGN KEY ("deliveryId") REFERENCES "MailDelivery" ("id")
        ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "EnterpriseInquiry_deliveryId_key" ON "EnterpriseInquiry" ("deliveryId");
CREATE UNIQUE INDEX "EnterpriseInquiry_organizationId_requestKey_key" ON "EnterpriseInquiry" ("organizationId", "requestKey");
CREATE INDEX "EnterpriseInquiry_organizationId_createdAt_id_idx" ON "EnterpriseInquiry" ("organizationId", "createdAt", "id");
