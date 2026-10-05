-- Expand only: keep all documents, versions and jobs unchanged. Run during the documented index maintenance window.
CREATE INDEX "Document_intake_fifo_idx" ON "Document" ("spaceId", "createdAt", "id") WHERE "deletedAt" IS NULL;
CREATE INDEX "DocumentJob_pending_fifo_idx" ON "DocumentJob" ("createdAt", "id") WHERE "status" <> 'READY';
