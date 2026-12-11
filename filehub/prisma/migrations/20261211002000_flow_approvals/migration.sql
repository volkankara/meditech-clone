ALTER TABLE "ReadingFlowRun" ADD COLUMN "grantsAccess" boolean NOT NULL DEFAULT false, ADD COLUMN clearance integer NOT NULL DEFAULT 2 CHECK (clearance BETWEEN 1 AND 5);
ALTER TABLE "ReadingFlowRun" DROP CONSTRAINT "ReadingFlowRun_status_check", ADD CHECK(status IN ('ACTIVE','COMPLETED','CANCELLED','REJECTED'));
DROP INDEX "ReadingFlowRun_one_current";
CREATE UNIQUE INDEX "ReadingFlowRun_one_current" ON "ReadingFlowRun"("versionId") WHERE status IN ('ACTIVE','COMPLETED');
CREATE INDEX "ReadingFlowRun_active_access" ON "ReadingFlowRun"("tenantId","versionId") WHERE status='ACTIVE' AND "grantsAccess";
ALTER TABLE "ReadingFlowStep" ADD COLUMN mode varchar(8) NOT NULL DEFAULT 'ACK' CHECK(mode IN ('ACK','VIEW','EDIT')),
  ADD COLUMN decision varchar(12) CHECK(decision IN ('ACK','APPROVED','REJECTED')), ADD COLUMN "decidedSequence" integer CHECK("decidedSequence">0);
CREATE TABLE "ReadingFlowRevision" (
  "runId" uuid NOT NULL REFERENCES "ReadingFlowRun"(id) ON DELETE CASCADE,
  "versionId" uuid NOT NULL REFERENCES "DocumentVersion"(id) ON DELETE CASCADE,
  PRIMARY KEY ("runId","versionId")
);
CREATE INDEX "ReadingFlowRevision_versionId_idx" ON "ReadingFlowRevision"("versionId");
