CREATE TABLE "StorageOperation" (
  "id" UUID NOT NULL,
  "documentId" UUID NOT NULL,
  "actorId" UUID,
  "kind" VARCHAR(12) NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "sourceSpaceId" UUID,
  "targetSpaceId" UUID NOT NULL,
  "sourceMount" VARCHAR(255),
  "targetMount" VARCHAR(255) NOT NULL,
  "storagePath" VARCHAR(2048),
  "versionId" UUID,
  "bytes" BIGINT NOT NULL,
  "expectedRevision" INTEGER,
  "leaseToken" UUID NOT NULL,
  "leaseExpiresAt" TIMESTAMP(3) NOT NULL,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastErrorCode" VARCHAR(80),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "StorageOperation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StorageOperation_kind_check" CHECK ("kind" IN ('PUT', 'MOVE')),
  CONSTRAINT "StorageOperation_status_check" CHECK ("status" IN ('PENDING', 'WRITTEN', 'RECOVERING', 'REVIEW_REQUIRED', 'COMMITTED', 'ROLLED_BACK')),
  CONSTRAINT "StorageOperation_bytes_check" CHECK ("bytes" >= 0),
  CONSTRAINT "StorageOperation_shape_check" CHECK (
    ("kind" = 'PUT' AND "storagePath" IS NOT NULL AND "versionId" IS NOT NULL)
    OR ("kind" = 'MOVE' AND "sourceSpaceId" IS NOT NULL AND "sourceMount" IS NOT NULL AND "sourceSpaceId" <> "targetSpaceId")
  )
);
CREATE INDEX "StorageOperation_status_leaseExpiresAt_nextAttemptAt_idx" ON "StorageOperation"("status", "leaseExpiresAt", "nextAttemptAt");
CREATE INDEX "StorageOperation_targetSpaceId_status_idx" ON "StorageOperation"("targetSpaceId", "status");
CREATE INDEX "StorageOperation_sourceSpaceId_status_idx" ON "StorageOperation"("sourceSpaceId", "status");
CREATE INDEX "StorageOperation_documentId_createdAt_idx" ON "StorageOperation"("documentId", "createdAt");
-- The lock survives process death and a lease timeout. Only recovery can release it; uncertain
-- outcomes retain both the document lock and target quota reservation instead of guessing.
CREATE UNIQUE INDEX "StorageOperation_one_active_document_idx" ON "StorageOperation"("documentId")
 WHERE "status" IN ('PENDING', 'WRITTEN', 'RECOVERING', 'REVIEW_REQUIRED');
