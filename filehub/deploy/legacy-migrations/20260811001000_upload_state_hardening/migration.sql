ALTER TYPE "UploadStatus" ADD VALUE 'FINALIZING';

CREATE TYPE "UploadConflictStrategy" AS ENUM ('FAIL', 'REPLACE');

ALTER TABLE "UploadSession"
ADD COLUMN "conflictStrategy" "UploadConflictStrategy" NOT NULL DEFAULT 'FAIL';
