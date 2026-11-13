ALTER TABLE "Document" ADD COLUMN "companySnapshot" JSONB;
ALTER TABLE "Notification" DROP CONSTRAINT "Notification_kind_check";
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_kind_check" CHECK ("kind" IN ('ASSIGNED', 'TASK_ASSIGNED', 'REVIEW_REQUESTED', 'CONTROL_REQUESTED', 'APPROVAL_REQUESTED', 'APPROVED', 'RETURNED', 'REJECTED', 'PROCESSING_FAILED', 'EXPIRY_APPROACHING'));

CREATE TABLE "SavedDocumentView" (
  "id" UUID PRIMARY KEY, "ownerId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "spaceId" UUID REFERENCES "SharedSpace"("id") ON DELETE CASCADE,
  "name" VARCHAR(160) NOT NULL, "filters" JSONB NOT NULL, "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "SavedDocumentView_ownerId_updatedAt_idx" ON "SavedDocumentView"("ownerId", "updatedAt");
CREATE INDEX "SavedDocumentView_spaceId_updatedAt_idx" ON "SavedDocumentView"("spaceId", "updatedAt");

CREATE TABLE "DocumentTaskBatch" (
  "id" UUID PRIMARY KEY, "documentId" UUID NOT NULL REFERENCES "Document"("id") ON DELETE CASCADE,
  "versionId" UUID NOT NULL REFERENCES "DocumentVersion"("id") ON DELETE CASCADE,
  "documentStatus" "DocumentStatus" NOT NULL, "workflowStep" INTEGER NOT NULL,
  "policy" VARCHAR(3) NOT NULL CHECK ("policy" IN ('ALL','ANY')),
  "status" VARCHAR(12) NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN','COMPLETED','CANCELLED')),
  "note" VARCHAR(1000) NOT NULL DEFAULT '', "createdById" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "completedAt" TIMESTAMP(3)
);
CREATE INDEX "DocumentTaskBatch_documentId_status_idx" ON "DocumentTaskBatch"("documentId", "status");
CREATE UNIQUE INDEX "DocumentTaskBatch_one_open" ON "DocumentTaskBatch"("documentId") WHERE "status" = 'OPEN';
CREATE TABLE "DocumentTask" (
  "id" UUID PRIMARY KEY, "batchId" UUID NOT NULL REFERENCES "DocumentTaskBatch"("id") ON DELETE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT,
  "sourceGroup" VARCHAR(250) NOT NULL DEFAULT '',
  "status" VARCHAR(12) NOT NULL DEFAULT 'OPEN' CHECK ("status" IN ('OPEN','DONE','SKIPPED')),
  "response" VARCHAR(1000) NOT NULL DEFAULT '', "completedAt" TIMESTAMP(3)
);
CREATE UNIQUE INDEX "DocumentTask_batchId_userId_key" ON "DocumentTask"("batchId", "userId");
CREATE INDEX "DocumentTask_userId_status_batchId_idx" ON "DocumentTask"("userId", "status", "batchId");
