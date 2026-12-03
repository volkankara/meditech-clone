-- Expand only: do not rewrite existing documents, decisions, audit records or routing payloads.
ALTER TABLE "DmsOutbox" ADD COLUMN "deliveryCursor" UUID;

CREATE TABLE "NotificationPreference" (
  "userId" UUID PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE,
  "workflowEnabled" BOOLEAN NOT NULL DEFAULT true,
  "processingEnabled" BOOLEAN NOT NULL DEFAULT true,
  "remindersEnabled" BOOLEAN NOT NULL DEFAULT true,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "Notification" (
  "id" UUID PRIMARY KEY,
  "eventId" UUID NOT NULL REFERENCES "DmsOutbox"("id") ON DELETE RESTRICT,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "documentId" UUID NOT NULL REFERENCES "Document"("id") ON DELETE CASCADE,
  "kind" VARCHAR(40) NOT NULL,
  "readAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT "Notification_kind_check" CHECK ("kind" IN ('ASSIGNED', 'REVIEW_REQUESTED', 'CONTROL_REQUESTED', 'APPROVAL_REQUESTED', 'APPROVED', 'RETURNED', 'REJECTED', 'PROCESSING_FAILED', 'EXPIRY_APPROACHING'))
);
CREATE UNIQUE INDEX "Notification_eventId_userId_key" ON "Notification"("eventId", "userId");
CREATE INDEX "Notification_userId_createdAt_id_idx" ON "Notification"("userId", "createdAt", "id");
CREATE INDEX "Notification_userId_readAt_idx" ON "Notification"("userId", "readAt");
CREATE INDEX "Notification_documentId_idx" ON "Notification"("documentId");
CREATE INDEX "DmsOutbox_notification_pending_idx" ON "DmsOutbox"("nextAttemptAt", "createdAt", "id")
  WHERE "eventName" = 'DOCUMENT_NOTIFICATION' AND "status" = 'QUEUED';
