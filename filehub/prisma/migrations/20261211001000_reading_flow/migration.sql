CREATE TABLE "ReadingFlowRun" (
 "id" UUID PRIMARY KEY, "versionId" UUID NOT NULL REFERENCES "DocumentVersion"("id") ON DELETE CASCADE,
 "tenantId" UUID NOT NULL, "templateId" INT NOT NULL, "templateVersion" INT NOT NULL CHECK ("templateVersion">0),
 "name" VARCHAR(120) NOT NULL, "status" VARCHAR(12) NOT NULL CHECK ("status" IN ('ACTIVE','COMPLETED','CANCELLED')),
 "position" INT NOT NULL DEFAULT 1 CHECK ("position" BETWEEN 1 AND 64),
 "assignedById" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT, "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "endedAt" TIMESTAMP(3), "cancelledById" UUID REFERENCES "User"("id") ON DELETE SET NULL, "reason" VARCHAR(500),
 CHECK (("status"='ACTIVE')=("endedAt" IS NULL))
);
CREATE INDEX "ReadingFlowRun_versionId_assignedAt_idx" ON "ReadingFlowRun"("versionId","assignedAt");
CREATE UNIQUE INDEX "ReadingFlowRun_one_current" ON "ReadingFlowRun"("versionId") WHERE "status"<>'CANCELLED';
CREATE TABLE "ReadingFlowStep" (
 "runId" UUID NOT NULL REFERENCES "ReadingFlowRun"("id") ON DELETE CASCADE,
 "position" INT NOT NULL CHECK ("position" BETWEEN 1 AND 64), "key" VARCHAR(170) NOT NULL, "label" VARCHAR(200) NOT NULL,
 "acknowledgedAt" TIMESTAMP(3), "readerId" UUID REFERENCES "User"("id") ON DELETE SET NULL, PRIMARY KEY ("runId","position")
);
