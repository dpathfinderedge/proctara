-- An alias belongs to the same organization and user as its validated object.
CREATE UNIQUE INDEX "PrivateAsset_organizationId_ownerId_id_key"
  ON "PrivateAsset" ("organizationId", "ownerId", id);
ALTER TABLE "PrivateAsset"
  ADD COLUMN "sourceId" TEXT,
  ADD CONSTRAINT "PrivateAsset_source_check" CHECK (
    "sourceId" IS NULL OR (
      "sourceId" <> id AND purpose = 'question' AND "quarantineCleaned"
      AND state IN ('ready','deleted')
    )
  ),
  ADD CONSTRAINT "PrivateAsset_organizationId_ownerId_sourceId_fkey"
    FOREIGN KEY ("organizationId","ownerId","sourceId")
    REFERENCES "PrivateAsset" ("organizationId","ownerId",id)
    ON DELETE RESTRICT ON UPDATE RESTRICT;
CREATE INDEX "PrivateAsset_sourceId_idx" ON "PrivateAsset" ("sourceId");

-- A reference cannot be redirected after authorization, including after publication.
CREATE TRIGGER immutable_asset_source BEFORE UPDATE OF "sourceId" ON "PrivateAsset"
FOR EACH ROW WHEN (OLD."sourceId" IS DISTINCT FROM NEW."sourceId")
EXECUTE FUNCTION prevent_version_change();
