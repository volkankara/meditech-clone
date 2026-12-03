CREATE TABLE "ArchiveRecoveryReceipt" (
  "operationId" UUID NOT NULL, "evidence" JSONB NOT NULL, "sha256" CHAR(64) NOT NULL,
  "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT "ArchiveRecoveryReceipt_pkey" PRIMARY KEY ("operationId"),
  CONSTRAINT "ArchiveRecoveryReceipt_sha_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
CREATE FUNCTION archive_recovery_receipt_append_only() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'ArchiveRecoveryReceipt is immutable technical evidence'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER archive_recovery_receipt_append_only BEFORE UPDATE OR DELETE ON "ArchiveRecoveryReceipt" FOR EACH ROW EXECUTE FUNCTION archive_recovery_receipt_append_only();
CREATE TRIGGER archive_recovery_receipt_no_truncate BEFORE TRUNCATE ON "ArchiveRecoveryReceipt" FOR EACH STATEMENT EXECUTE FUNCTION archive_recovery_receipt_append_only();
