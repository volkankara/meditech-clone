CREATE TABLE "ReadingFlowEdge" (
  "runId" uuid NOT NULL,
  "fromPosition" integer NOT NULL,
  "toPosition" integer NOT NULL,
  PRIMARY KEY ("runId","toPosition","fromPosition"),
  FOREIGN KEY ("runId","fromPosition") REFERENCES "ReadingFlowStep"("runId",position) ON DELETE CASCADE,
  FOREIGN KEY ("runId","toPosition") REFERENCES "ReadingFlowStep"("runId",position) ON DELETE CASCADE,
  CHECK ("fromPosition"<"toPosition")
);
-- All instances published before this migration had serial steps.
INSERT INTO "ReadingFlowEdge" ("runId","fromPosition","toPosition")
SELECT "runId",position-1,position FROM "ReadingFlowStep" WHERE position>1;
CREATE INDEX "ReadingFlowRun_active_tenant" ON "ReadingFlowRun"("tenantId") WHERE status='ACTIVE';
ALTER TABLE "ReadingFlowRun" ALTER COLUMN "templateId" DROP NOT NULL,
  ALTER COLUMN "templateVersion" DROP NOT NULL,
  ADD CHECK (("templateId" IS NULL)=("templateVersion" IS NULL));
