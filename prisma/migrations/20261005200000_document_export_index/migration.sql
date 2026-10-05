-- Expand only. Global FIFO cursor prevents re-sorting the complete authorized export on every bounded batch.
CREATE INDEX "Document_export_fifo_idx" ON "Document" ("createdAt", "id") WHERE "deletedAt" IS NULL;
