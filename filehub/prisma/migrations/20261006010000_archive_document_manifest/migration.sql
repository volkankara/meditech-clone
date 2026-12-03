-- No guessed manifest for existing ZIPs. Their bytes remain untouched and can be rebuilt.
ALTER TABLE "ArchiveJob" ADD COLUMN "dmsManifest" JSONB;
