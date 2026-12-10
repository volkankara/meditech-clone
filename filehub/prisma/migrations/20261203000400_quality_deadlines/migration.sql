ALTER TABLE "DocumentDistribution" ADD COLUMN "readDays" INTEGER CHECK ("readDays" BETWEEN 1 AND 3650);
ALTER TABLE "ReleaseReadReceipt" ADD COLUMN "dueOn" DATE;
CREATE INDEX "release_pending_deadline" ON "ReleaseReadReceipt" ("dueOn") WHERE "withdrawnAt" IS NULL AND "acknowledgedAt" IS NULL;
CREATE INDEX "action_pending_deadline" ON "QualityAction" ("dueAt") WHERE "completedAt" IS NULL;

CREATE TABLE "QualityDeadlineNotice" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "recipientId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "sourceId" UUID NOT NULL,
  "assigneeId" UUID NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "kind" VARCHAR(10) NOT NULL CHECK (kind IN ('READ','ACTION')),
  "dueOn" DATE NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("kind","sourceId","assigneeId","recipientId","dueOn")
);
CREATE INDEX "QualityDeadlineNotice_recipientId_createdAt_idx" ON "QualityDeadlineNotice" ("recipientId","createdAt");
