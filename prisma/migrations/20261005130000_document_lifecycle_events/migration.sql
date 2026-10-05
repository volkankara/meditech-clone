-- RECEIVED/PUBLISHED semantiğini durum enumunu büyütmeden olay zamanlarıyla raporla.
ALTER TABLE "Document"
  ADD COLUMN "receivedAt" TIMESTAMP(3),
  ADD COLUMN "publishedAt" TIMESTAMP(3);

CREATE INDEX "Document_receivedAt_idx" ON "Document"("receivedAt");
CREATE INDEX "Document_publishedAt_idx" ON "Document"("publishedAt");
