ALTER TABLE "SharedSpace"
ADD COLUMN "closedAt" TIMESTAMP(3);

DROP INDEX IF EXISTS "SharedSpace_ownerId_deletedAt_idx";
DROP INDEX IF EXISTS "SharedSpace_visibility_provisioningStatus_deletedAt_idx";

CREATE INDEX "SharedSpace_ownerId_closedAt_deletedAt_idx" ON "SharedSpace"("ownerId", "closedAt", "deletedAt");
CREATE INDEX "SharedSpace_visibility_provisioningStatus_closedAt_deletedAt_idx" ON "SharedSpace"("visibility", "provisioningStatus", "closedAt", "deletedAt");
