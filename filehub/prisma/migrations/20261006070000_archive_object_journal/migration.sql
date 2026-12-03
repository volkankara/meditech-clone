ALTER TABLE "ArchiveJob" ADD COLUMN "leaseToken" UUID, ADD COLUMN "leaseUntil" TIMESTAMP(3), ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
CREATE TABLE "ArchiveObjectOperation" (
  "id" UUID NOT NULL, "archiveJobId" UUID NOT NULL, "parentOperationId" UUID,
  "kind" VARCHAR(12) NOT NULL, "phase" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  "resultRef" VARCHAR(2048) NOT NULL, "sizeBytes" BIGINT NOT NULL, "sha256" CHAR(64), "etag" VARCHAR(255),
  "reservedBytes" BIGINT NOT NULL DEFAULT 0, "providerWriteCompleted" BOOLEAN NOT NULL DEFAULT false,
  "leaseToken" UUID NOT NULL, "leaseUntil" TIMESTAMP(3) NOT NULL,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()), "attempts" INTEGER NOT NULL DEFAULT 0,
  "errorCode" VARCHAR(80), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()), "updatedAt" TIMESTAMP(3) NOT NULL, "completedAt" TIMESTAMP(3),
  CONSTRAINT "ArchiveObjectOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ArchiveObjectOperation_kind_check" CHECK ("kind" IN ('PUT', 'DELETE')),
  CONSTRAINT "ArchiveObjectOperation_bytes_check" CHECK ("sizeBytes" >= 0 AND "reservedBytes" >= 0),
  CONSTRAINT "ArchiveObjectOperation_phase_check" CHECK ("phase" IN ('PENDING', 'UPLOADING', 'WRITTEN', 'PUBLISHED', 'CLEANUP_REQUIRED', 'DELETING', 'DELETED', 'ROLLED_BACK', 'REVIEW_REQUIRED'))
);
CREATE INDEX "ArchiveObjectOperation_phase_nextAttemptAt_leaseUntil_idx" ON "ArchiveObjectOperation"("phase", "nextAttemptAt", "leaseUntil");
CREATE INDEX "ArchiveObjectOperation_archiveJobId_kind_idx" ON "ArchiveObjectOperation"("archiveJobId", "kind");
CREATE INDEX "ArchiveObjectOperation_resultRef_idx" ON "ArchiveObjectOperation"("resultRef");
CREATE TABLE "ArchivePublicationReceipt" (
  "operationId" UUID NOT NULL, "archiveJobId" UUID NOT NULL, "resultRef" VARCHAR(2048) NOT NULL,
  "sizeBytes" BIGINT NOT NULL, "sha256" CHAR(64) NOT NULL, "etag" VARCHAR(255) NOT NULL, "manifestSha256" CHAR(64) NOT NULL,
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT "ArchivePublicationReceipt_pkey" PRIMARY KEY ("operationId"),
  CONSTRAINT "ArchivePublicationReceipt_bytes_check" CHECK ("sizeBytes" >= 0),
  CONSTRAINT "ArchivePublicationReceipt_sha_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$' AND "manifestSha256" ~ '^[0-9a-f]{64}$')
);
CREATE UNIQUE INDEX "ArchivePublicationReceipt_archiveJobId_key" ON "ArchivePublicationReceipt"("archiveJobId");
CREATE UNIQUE INDEX "ArchivePublicationReceipt_resultRef_key" ON "ArchivePublicationReceipt"("resultRef");
CREATE FUNCTION archive_publication_receipt_append_only() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'ArchivePublicationReceipt is immutable technical evidence'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER archive_publication_receipt_append_only BEFORE UPDATE OR DELETE ON "ArchivePublicationReceipt" FOR EACH ROW EXECUTE FUNCTION archive_publication_receipt_append_only();
CREATE TRIGGER archive_publication_receipt_no_truncate BEFORE TRUNCATE ON "ArchivePublicationReceipt" FOR EACH STATEMENT EXECUTE FUNCTION archive_publication_receipt_append_only();
