ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);

UPDATE "User"
SET "deletedAt" = "updatedAt"
WHERE "status" = 'DISABLED'
  AND "displayName" LIKE '% (Silindi)';

CREATE INDEX "User_deletedAt_idx" ON "User"("deletedAt");
