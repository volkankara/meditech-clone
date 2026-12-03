CREATE TYPE "StorageObservationStatus" AS ENUM ('RUNNING', 'COMPLETE', 'DRIFT', 'INCOMPLETE', 'TRUNCATED', 'FAILED');
CREATE TABLE "StorageReconciliationCursor" (
  "id" VARCHAR(40) PRIMARY KEY, "cursorSpaceId" UUID, "leaseToken" UUID,
  "leaseUntil" TIMESTAMP(3), "lastRunId" UUID, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "StorageReconciliationRun" (
  "id" UUID PRIMARY KEY, "status" "StorageObservationStatus" NOT NULL DEFAULT 'RUNNING',
  "cursorBefore" UUID, "cursorAfter" UUID, "spaceCount" INTEGER NOT NULL DEFAULT 0,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()), "completedAt" TIMESTAMP(3), "errorCode" VARCHAR(80),
  CONSTRAINT "StorageReconciliationRun_bounded" CHECK ("spaceCount" BETWEEN 0 AND 10),
  CONSTRAINT "StorageReconciliationRun_completion" CHECK (("status" = 'RUNNING') = ("completedAt" IS NULL))
);
CREATE TABLE "StorageReconciliationObservation" (
  "id" UUID PRIMARY KEY, "runId" UUID NOT NULL, "spaceId" UUID NOT NULL,
  "status" "StorageObservationStatus" NOT NULL, "databaseUsedBytes" BIGINT NOT NULL,
  "providerUsedBytes" BIGINT, "providerAvailableBytes" BIGINT, "driftBytes" BIGINT,
  "expectedPhysicalFiles" INTEGER NOT NULL, "observedPhysicalFiles" INTEGER NOT NULL,
  "knownPhysicalFiles" INTEGER NOT NULL, "missingCount" INTEGER NOT NULL,
  "sizeMismatchCount" INTEGER NOT NULL, "unknownCount" INTEGER NOT NULL,
  "reasonCodes" VARCHAR(80)[] NOT NULL, "samples" JSONB NOT NULL,
  "databaseFingerprint" CHAR(64) NOT NULL, "evidenceSha256" CHAR(64) NOT NULL,
  "observedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT "StorageReconciliationObservation_run_fkey" FOREIGN KEY ("runId") REFERENCES "StorageReconciliationRun"("id") ON DELETE RESTRICT,
  CONSTRAINT "StorageReconciliationObservation_valid" CHECK (
    "status" <> 'RUNNING' AND "databaseUsedBytes" >= 0
    AND ("providerUsedBytes" IS NULL OR "providerUsedBytes" >= 0)
    AND ("providerAvailableBytes" IS NULL OR "providerAvailableBytes" >= 0)
    AND "expectedPhysicalFiles" >= 0 AND "observedPhysicalFiles" >= 0 AND "knownPhysicalFiles" >= 0
    AND "missingCount" >= 0 AND "sizeMismatchCount" >= 0 AND "unknownCount" >= 0
    AND jsonb_typeof("samples") = 'array' AND jsonb_array_length("samples") <= 20
    AND "databaseFingerprint" ~ '^[a-f0-9]{64}$' AND "evidenceSha256" ~ '^[a-f0-9]{64}$'
  )
);
CREATE INDEX "StorageReconciliationRun_startedAt_idx" ON "StorageReconciliationRun"("startedAt");
CREATE UNIQUE INDEX "StorageReconciliationObservation_runId_spaceId_key" ON "StorageReconciliationObservation"("runId", "spaceId");
CREATE INDEX "StorageReconciliationObservation_spaceId_observedAt_idx" ON "StorageReconciliationObservation"("spaceId", "observedAt");
CREATE FUNCTION valid_storage_observation_samples(value JSONB) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_typeof(value) = 'array' AND NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(value) AS item WHERE jsonb_typeof(item) <> 'object'
    OR NOT (item ? 'kind' AND item ? 'pathSha256') OR COALESCE(item->>'pathSha256', '') !~ '^[a-f0-9]{64}$'
    OR COALESCE(item->>'kind', '') NOT IN ('UNKNOWN_FILE', 'UNKNOWN_DIRECTORY', 'UNKNOWN_OR_ORPHAN_DIRECTORY', 'UNKNOWN_OR_ORPHAN_FILE', 'SIZE_MISMATCH', 'INVALID_REFERENCE', 'MISSING_FILE')
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(item) AS key WHERE key NOT IN ('kind', 'pathSha256', 'expectedBytes', 'observedBytes'))
    OR (item ? 'expectedBytes' AND COALESCE(item->>'expectedBytes', '') !~ '^[0-9]+$')
    OR (item ? 'observedBytes' AND COALESCE(item->>'observedBytes', '') !~ '^[0-9]+$')
  )
$$;
ALTER TABLE "StorageReconciliationObservation" ADD CONSTRAINT "StorageReconciliationObservation_samples_private" CHECK (valid_storage_observation_samples("samples"));
CREATE FUNCTION prevent_storage_observation_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Storage observation evidence is immutable'; END $$;
CREATE TRIGGER "StorageReconciliationObservation_immutable" BEFORE UPDATE OR DELETE ON "StorageReconciliationObservation"
FOR EACH ROW EXECUTE FUNCTION prevent_storage_observation_mutation();
CREATE TRIGGER "StorageReconciliationObservation_no_truncate" BEFORE TRUNCATE ON "StorageReconciliationObservation"
FOR EACH STATEMENT EXECUTE FUNCTION prevent_storage_observation_mutation();
CREATE TRIGGER "StorageReconciliationRun_no_truncate" BEFORE TRUNCATE ON "StorageReconciliationRun"
FOR EACH STATEMENT EXECUTE FUNCTION prevent_storage_observation_mutation();
CREATE FUNCTION restrict_storage_observer_run_completion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD."status" <> 'RUNNING' OR NEW."status" = 'RUNNING'
    OR NEW."id" IS DISTINCT FROM OLD."id" OR NEW."startedAt" IS DISTINCT FROM OLD."startedAt"
    OR NEW."cursorBefore" IS DISTINCT FROM OLD."cursorBefore"
  THEN RAISE EXCEPTION 'Storage observer run can only complete once'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "StorageReconciliationRun_complete_once" BEFORE UPDATE OR DELETE ON "StorageReconciliationRun"
FOR EACH ROW EXECUTE FUNCTION restrict_storage_observer_run_completion();
