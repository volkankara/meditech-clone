-- Immutable, actor-free commit evidence; this is not an ActivityLog exemption workaround.
CREATE TABLE "StorageCommitReceipt" (
  "operationId" UUID NOT NULL,
  "documentId" UUID NOT NULL,
  "sourceSpaceId" UUID,
  "targetSpaceId" UUID NOT NULL,
  "kind" VARCHAR(12) NOT NULL,
  "bytes" BIGINT NOT NULL,
  "documentRevision" INTEGER NOT NULL,
  "currentVersionId" UUID NOT NULL,
  "snapshot" JSONB NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "committedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT "StorageCommitReceipt_pkey" PRIMARY KEY ("operationId"),
  CONSTRAINT "StorageCommitReceipt_kind_check" CHECK ("kind" IN ('PUT', 'MOVE')),
  CONSTRAINT "StorageCommitReceipt_bytes_check" CHECK ("bytes" >= 0),
  CONSTRAINT "StorageCommitReceipt_revision_check" CHECK ("documentRevision" > 0),
  CONSTRAINT "StorageCommitReceipt_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
CREATE INDEX "StorageCommitReceipt_documentId_committedAt_idx" ON "StorageCommitReceipt"("documentId", "committedAt");

CREATE FUNCTION storage_commit_receipt_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'StorageCommitReceipt is immutable technical commit evidence';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER storage_commit_receipt_append_only
BEFORE UPDATE OR DELETE ON "StorageCommitReceipt"
FOR EACH ROW EXECUTE FUNCTION storage_commit_receipt_append_only();
CREATE TRIGGER storage_commit_receipt_no_truncate
BEFORE TRUNCATE ON "StorageCommitReceipt"
FOR EACH STATEMENT EXECUTE FUNCTION storage_commit_receipt_append_only();
