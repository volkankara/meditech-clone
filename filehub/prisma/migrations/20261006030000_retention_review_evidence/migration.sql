-- Append-only approval evidence. No legacy backfill, storage write, destruction switch or executor.
CREATE TABLE "RetentionReviewRequest" (
  "id" UUID PRIMARY KEY, "clientKey" UUID NOT NULL,
  "documentId" UUID NOT NULL, "requesterId" UUID NOT NULL, "requesterName" VARCHAR(120) NOT NULL,
  "schemaId" UUID NOT NULL, "snapshotHash" CHAR(64) NOT NULL, "snapshot" JSONB NOT NULL,
  "requiredApprovals" INTEGER NOT NULL CHECK ("requiredApprovals" BETWEEN 2 AND 5),
  "reason" VARCHAR(1000) NOT NULL CHECK (length(trim("reason")) BETWEEN 3 AND 1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now())
);
CREATE UNIQUE INDEX "RetentionReviewRequest_clientKey_key" ON "RetentionReviewRequest"("clientKey");
CREATE INDEX "RetentionReviewRequest_documentId_createdAt_id_idx" ON "RetentionReviewRequest"("documentId", "createdAt", "id");
CREATE TABLE "RetentionReviewDecision" (
  "id" UUID PRIMARY KEY, "requestId" UUID NOT NULL REFERENCES "RetentionReviewRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorId" UUID NOT NULL, "actorName" VARCHAR(120) NOT NULL,
  "decision" VARCHAR(12) NOT NULL CHECK ("decision" IN ('APPROVE', 'REJECT', 'CANCEL')),
  "reason" VARCHAR(1000) NOT NULL CHECK (length(trim("reason")) BETWEEN 3 AND 1000),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now())
);
CREATE UNIQUE INDEX "RetentionReviewDecision_requestId_actorId_key" ON "RetentionReviewDecision"("requestId", "actorId");
CREATE TABLE "RetentionReviewEvidence" (
  "id" UUID PRIMARY KEY, "requestId" UUID NOT NULL REFERENCES "RetentionReviewRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "manifest" JSONB NOT NULL, "sha256" CHAR(64) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now())
);
CREATE UNIQUE INDEX "RetentionReviewEvidence_requestId_key" ON "RetentionReviewEvidence"("requestId");
CREATE FUNCTION filehub_retention_review_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Retention review requests, decisions and evidence are immutable';
END;
$$;
CREATE TRIGGER "RetentionReviewRequest_immutable" BEFORE UPDATE OR DELETE ON "RetentionReviewRequest" FOR EACH ROW EXECUTE FUNCTION filehub_retention_review_immutable();
CREATE TRIGGER "RetentionReviewDecision_immutable" BEFORE UPDATE OR DELETE ON "RetentionReviewDecision" FOR EACH ROW EXECUTE FUNCTION filehub_retention_review_immutable();
CREATE TRIGGER "RetentionReviewEvidence_immutable" BEFORE UPDATE OR DELETE ON "RetentionReviewEvidence" FOR EACH ROW EXECUTE FUNCTION filehub_retention_review_immutable();
