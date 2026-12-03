-- Keep the legacy notification kinds valid when enabling release acknowledgements.
ALTER TABLE "Notification"
    DROP CONSTRAINT "Notification_kind_check",
    ADD CONSTRAINT "Notification_kind_check" CHECK ("kind" IN (
        'ASSIGNED', 'TASK_ASSIGNED', 'READ_REQUESTED', 'REVIEW_REQUESTED', 'CONTROL_REQUESTED',
        'APPROVAL_REQUESTED', 'APPROVED', 'RETURNED', 'REJECTED', 'PROCESSING_FAILED', 'EXPIRY_APPROACHING'
    ));

-- CreateEnum
CREATE TYPE "QualityStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'VERIFY', 'CLOSED');
CREATE TYPE "QualityActionType" AS ENUM ('CORRECTIVE', 'PREVENTIVE');

-- CreateTable
CREATE TABLE "QualityCase" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "spaceId" UUID NOT NULL,
    "versionId" UUID,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "source" VARCHAR(30) NOT NULL,
    "ownerId" UUID NOT NULL,
    "reporterId" UUID NOT NULL,
    "dueAt" DATE NOT NULL,
    "rootCause" VARCHAR(4000) NOT NULL DEFAULT '',
    "status" "QualityStatus" NOT NULL DEFAULT 'OPEN',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "QualityCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityAction" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "actionType" "QualityActionType" NOT NULL DEFAULT 'CORRECTIVE',
    "assigneeId" UUID NOT NULL,
    "description" VARCHAR(2000) NOT NULL,
    "dueAt" DATE NOT NULL,
    "result" VARCHAR(3000) NOT NULL DEFAULT '',
    "evidence" VARCHAR(2000) NOT NULL DEFAULT '',
    "evidenceVersionId" UUID,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QualityAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityEvent" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "actionId" UUID,
    "actorId" UUID NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "note" VARCHAR(4000) NOT NULL,
    "evidence" VARCHAR(2000) NOT NULL DEFAULT '',
    "evidenceVersionId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QualityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentDistribution" (
    "documentId" UUID NOT NULL,
    "userIds" UUID[],
    "unitIds" UUID[],
    "reviewDays" INTEGER,
    "nextReviewAt" DATE,

    CONSTRAINT "DocumentDistribution_pkey" PRIMARY KEY ("documentId")
);

-- CreateTable
CREATE TABLE "ReleaseReadReceipt" (
    "versionId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgedAt" TIMESTAMP(3),
    "withdrawnAt" TIMESTAMP(3),

    CONSTRAINT "ReleaseReadReceipt_pkey" PRIMARY KEY ("versionId","userId")
);

-- CreateTable
CREATE TABLE "ReleasePaperCopy" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "location" VARCHAR(180) NOT NULL,
    "issuedById" UUID NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returnedAt" TIMESTAMP(3),
    "returnedById" UUID,

    CONSTRAINT "ReleasePaperCopy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseReview" (
    "id" UUID NOT NULL,
    "versionId" UUID NOT NULL,
    "reviewerId" UUID NOT NULL,
    "note" VARCHAR(1000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReleaseReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QualityCase_number_key" ON "QualityCase"("number");

-- CreateIndex
CREATE INDEX "QualityCase_spaceId_status_dueAt_idx" ON "QualityCase"("spaceId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "QualityAction_caseId_completedAt_idx" ON "QualityAction"("caseId", "completedAt");

-- CreateIndex
CREATE INDEX "QualityEvent_caseId_createdAt_idx" ON "QualityEvent"("caseId", "createdAt");

-- CreateIndex
CREATE INDEX "ReleaseReadReceipt_userId_acknowledgedAt_idx" ON "ReleaseReadReceipt"("userId", "acknowledgedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReleasePaperCopy_versionId_label_key" ON "ReleasePaperCopy"("versionId", "label");

-- CreateIndex
CREATE INDEX "ReleaseReview_versionId_createdAt_idx" ON "ReleaseReview"("versionId", "createdAt");

-- AddForeignKey
ALTER TABLE "QualityCase" ADD CONSTRAINT "QualityCase_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityCase" ADD CONSTRAINT "QualityCase_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityCase" ADD CONSTRAINT "QualityCase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityCase" ADD CONSTRAINT "QualityCase_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityAction" ADD CONSTRAINT "QualityAction_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "QualityCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityAction" ADD CONSTRAINT "QualityAction_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityAction" ADD CONSTRAINT "QualityAction_evidenceVersionId_fkey" FOREIGN KEY ("evidenceVersionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityEvent" ADD CONSTRAINT "QualityEvent_evidenceVersionId_fkey" FOREIGN KEY ("evidenceVersionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityEvent" ADD CONSTRAINT "QualityEvent_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "QualityCase"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QualityEvent" ADD CONSTRAINT "QualityEvent_actionId_fkey" FOREIGN KEY ("actionId") REFERENCES "QualityAction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityEvent" ADD CONSTRAINT "QualityEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentDistribution" ADD CONSTRAINT "DocumentDistribution_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseReadReceipt" ADD CONSTRAINT "ReleaseReadReceipt_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseReadReceipt" ADD CONSTRAINT "ReleaseReadReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleasePaperCopy" ADD CONSTRAINT "ReleasePaperCopy_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseReview" ADD CONSTRAINT "ReleaseReview_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseReview" ADD CONSTRAINT "ReleaseReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

