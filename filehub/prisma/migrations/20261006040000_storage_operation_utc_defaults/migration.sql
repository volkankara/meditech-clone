-- Timestamp columns are UTC instants throughout the DMS. Do not depend on the provider's SQL
-- session timezone when a recovery/sweep intent is created by a native SQL client.
ALTER TABLE "StorageOperation"
  ALTER COLUMN "createdAt" SET DEFAULT timezone('utc', now()),
  ALTER COLUMN "nextAttemptAt" SET DEFAULT timezone('utc', now());
