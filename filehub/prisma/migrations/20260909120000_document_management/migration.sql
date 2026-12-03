-- CreateEnum
CREATE TYPE "SpaceKind" AS ENUM ('SHARED', 'PERSONAL', 'INTAKE');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('DRAFT', 'REVIEW', 'APPROVED', 'REJECTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DocumentConfidentiality" AS ENUM ('INTERNAL', 'CONFIDENTIAL');

-- CreateEnum
CREATE TYPE "ProcessingStatus" AS ENUM ('QUEUED', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "DocumentDecisionAction" AS ENUM ('SUBMIT', 'APPROVE', 'REJECT', 'ARCHIVE', 'RESTORE');

-- CreateEnum
CREATE TYPE "ContractReviewStatus" AS ENUM ('RUNNING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "IntakeStatus" AS ENUM ('PENDING', 'NEEDS_REVIEW', 'ROUTED');

-- CreateEnum
CREATE TYPE "IntakeSource" AS ENUM ('UPLOAD', 'GMAIL');

-- AlterEnum
ALTER TYPE "SpaceRole" ADD VALUE 'REVIEWER';

-- AlterTable
ALTER TABLE "SharedSpace" ADD COLUMN     "department" VARCHAR(120),
ADD COLUMN     "kind" "SpaceKind" NOT NULL DEFAULT 'SHARED';

-- CreateTable
CREATE TABLE "Document" (
    "id" UUID NOT NULL,
    "spaceId" UUID NOT NULL,
    "number" VARCHAR(80) NOT NULL,
    "title" VARCHAR(250) NOT NULL,
    "type" VARCHAR(80) NOT NULL,
    "project" VARCHAR(250) NOT NULL DEFAULT '',
    "company" VARCHAR(250) NOT NULL DEFAULT '',
    "documentDate" VARCHAR(10) NOT NULL DEFAULT '',
    "expiry" VARCHAR(10) NOT NULL DEFAULT '',
    "confidentiality" "DocumentConfidentiality" NOT NULL DEFAULT 'INTERNAL',
    "tags" VARCHAR(500) NOT NULL DEFAULT '',
    "notes" VARCHAR(4000) NOT NULL DEFAULT '',
    "status" "DocumentStatus" NOT NULL DEFAULT 'DRAFT',
    "currentVersionId" UUID,
    "releasedVersionId" UUID,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "hold" BOOLEAN NOT NULL DEFAULT false,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentVersion" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "storagePath" VARCHAR(2048) NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "mime" VARCHAR(120) NOT NULL,
    "size" BIGINT NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "metadata" JSONB NOT NULL,
    "pageCount" INTEGER NOT NULL DEFAULT 0,
    "processing" "ProcessingStatus" NOT NULL DEFAULT 'QUEUED',
    "processor" VARCHAR(120) NOT NULL DEFAULT '',
    "error" VARCHAR(400) NOT NULL DEFAULT '',
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentPage" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "searchText" TEXT NOT NULL,
    "confidence" INTEGER,

    CONSTRAINT "DocumentPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentJob" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "status" "ProcessingStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" VARCHAR(400) NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentDecision" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "action" "DocumentDecisionAction" NOT NULL,
    "reason" VARCHAR(1000) NOT NULL DEFAULT '',
    "actorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContractReview" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "status" "ContractReviewStatus" NOT NULL DEFAULT 'RUNNING',
    "profile" JSONB NOT NULL,
    "model" VARCHAR(80) NOT NULL,
    "sourceHash" CHAR(64) NOT NULL,
    "result" JSONB,
    "error" VARCHAR(500) NOT NULL DEFAULT '',
    "selection" JSONB,
    "draftVersionId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContractReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoutingRule" (
    "id" UUID NOT NULL,
    "intakeSpaceId" UUID NOT NULL,
    "documentType" VARCHAR(80) NOT NULL,
    "targetSpaceId" UUID NOT NULL,
    "automatic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoutingRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntakeRecord" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "sourceSpaceId" UUID NOT NULL,
    "source" "IntakeSource" NOT NULL DEFAULT 'UPLOAD',
    "predictedType" VARCHAR(80) NOT NULL DEFAULT 'Diğer',
    "confidence" INTEGER NOT NULL DEFAULT 0,
    "reason" VARCHAR(500) NOT NULL DEFAULT '',
    "status" "IntakeStatus" NOT NULL DEFAULT 'PENDING',
    "targetSpaceId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IntakeRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GmailCursor" (
    "spaceId" UUID NOT NULL,
    "cursor" VARCHAR(500) NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GmailCursor_pkey" PRIMARY KEY ("spaceId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Document_currentVersionId_key" ON "Document"("currentVersionId");

-- CreateIndex
CREATE INDEX "Document_spaceId_status_updatedAt_idx" ON "Document"("spaceId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "Document_status_expiry_idx" ON "Document"("status", "expiry");

-- CreateIndex
CREATE UNIQUE INDEX "Document_spaceId_number_key" ON "Document"("spaceId", "number");

-- CreateIndex
CREATE INDEX "DocumentVersion_processing_createdAt_idx" ON "DocumentVersion"("processing", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentVersion_documentId_sequence_key" ON "DocumentVersion"("documentId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentPage_versionId_number_key" ON "DocumentPage"("versionId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentJob_versionId_key" ON "DocumentJob"("versionId");

-- CreateIndex
CREATE INDEX "DocumentJob_status_createdAt_idx" ON "DocumentJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "DocumentDecision_documentId_createdAt_idx" ON "DocumentDecision"("documentId", "createdAt");

-- CreateIndex
CREATE INDEX "ContractReview_documentId_createdAt_idx" ON "ContractReview"("documentId", "createdAt");

-- CreateIndex
CREATE INDEX "ContractReview_createdById_status_updatedAt_idx" ON "ContractReview"("createdById", "status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "RoutingRule_intakeSpaceId_documentType_key" ON "RoutingRule"("intakeSpaceId", "documentType");

-- CreateIndex
CREATE UNIQUE INDEX "IntakeRecord_documentId_key" ON "IntakeRecord"("documentId");

-- CreateIndex
CREATE INDEX "IntakeRecord_sourceSpaceId_status_idx" ON "IntakeRecord"("sourceSpaceId", "status");

-- CreateIndex
CREATE INDEX "SharedSpace_ownerId_kind_department_idx" ON "SharedSpace"("ownerId", "kind", "department");

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "DocumentVersion"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_releasedVersionId_fkey" FOREIGN KEY ("releasedVersionId") REFERENCES "DocumentVersion"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentPage" ADD CONSTRAINT "DocumentPage_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentJob" ADD CONSTRAINT "DocumentJob_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentDecision" ADD CONSTRAINT "DocumentDecision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentDecision" ADD CONSTRAINT "DocumentDecision_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentDecision" ADD CONSTRAINT "DocumentDecision_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractReview" ADD CONSTRAINT "ContractReview_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractReview" ADD CONSTRAINT "ContractReview_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractReview" ADD CONSTRAINT "ContractReview_draftVersionId_fkey" FOREIGN KEY ("draftVersionId") REFERENCES "DocumentVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractReview" ADD CONSTRAINT "ContractReview_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoutingRule" ADD CONSTRAINT "RoutingRule_intakeSpaceId_fkey" FOREIGN KEY ("intakeSpaceId") REFERENCES "SharedSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoutingRule" ADD CONSTRAINT "RoutingRule_targetSpaceId_fkey" FOREIGN KEY ("targetSpaceId") REFERENCES "SharedSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntakeRecord" ADD CONSTRAINT "IntakeRecord_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntakeRecord" ADD CONSTRAINT "IntakeRecord_sourceSpaceId_fkey" FOREIGN KEY ("sourceSpaceId") REFERENCES "SharedSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntakeRecord" ADD CONSTRAINT "IntakeRecord_targetSpaceId_fkey" FOREIGN KEY ("targetSpaceId") REFERENCES "SharedSpace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GmailCursor" ADD CONSTRAINT "GmailCursor_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Belge onay yetkisi: MANAGER içerik rolü yeni APPROVE bitini (64) de kapsar. Alan sahipleri zaten tüm bitlere sahiptir.
UPDATE "SpaceMember" SET "permissions" = "permissions" | 64 WHERE "role" = 'MANAGER';
