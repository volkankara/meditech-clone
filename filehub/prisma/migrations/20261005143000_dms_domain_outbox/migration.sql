CREATE TABLE "DmsOutbox" (
  "id" UUID NOT NULL,
  "eventName" VARCHAR(80) NOT NULL,
  "uniqueKey" VARCHAR(200) NOT NULL,
  "payload" JSONB NOT NULL,
  "status" "ProcessingStatus" NOT NULL DEFAULT 'QUEUED',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "leaseToken" UUID,
  "leaseUntil" TIMESTAMP(3),
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  "deadLetterAt" TIMESTAMP(3),
  "error" VARCHAR(400) NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "DmsOutbox_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DmsOutbox_uniqueKey_key" ON "DmsOutbox"("uniqueKey");
CREATE INDEX "DmsOutbox_status_nextAttemptAt_leaseUntil_idx" ON "DmsOutbox"("status", "nextAttemptAt", "leaseUntil");
