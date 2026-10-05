ALTER TABLE "DocumentJob"
  ADD COLUMN "leaseToken" UUID,
  ADD COLUMN "leaseUntil" TIMESTAMP(3),
  ADD COLUMN "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  ADD COLUMN "deadLetterAt" TIMESTAMP(3);
CREATE INDEX "DocumentJob_status_nextAttemptAt_leaseUntil_idx" ON "DocumentJob"("status", "nextAttemptAt", "leaseUntil");

-- Existing files have no malware evidence. Requeue them without declaring them safe or discarding extracted pages.
INSERT INTO "DocumentJob" ("id", "versionId", "status", "attempts", "error", "createdAt", "updatedAt")
SELECT gen_random_uuid(), "id", 'QUEUED', 0, '', timezone('utc', now()), timezone('utc', now())
  FROM "DocumentVersion" WHERE "malwareScan" <> 'CLEAN'
ON CONFLICT ("versionId") DO UPDATE
SET "status" = 'QUEUED', "attempts" = 0, "error" = '', "updatedAt" = timezone('utc', now());
