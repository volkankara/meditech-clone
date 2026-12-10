BEGIN;

CREATE TABLE "InternalAuditFinding" (
    "id" UUID NOT NULL PRIMARY KEY,
    "number" SERIAL NOT NULL,
    "spaceId" UUID NOT NULL,
    "auditReference" VARCHAR(120) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "reporterId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InternalAuditFinding_spaceId_fkey" FOREIGN KEY ("spaceId")
        REFERENCES "SharedSpace"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "InternalAuditFinding_reporterId_fkey" FOREIGN KEY ("reporterId")
        REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "InternalAuditFinding_number_key" ON "InternalAuditFinding"("number");
CREATE UNIQUE INDEX "InternalAuditFinding_id_spaceId_key" ON "InternalAuditFinding"("id", "spaceId");
CREATE INDEX "InternalAuditFinding_spaceId_number_idx" ON "InternalAuditFinding"("spaceId", "number");

ALTER TABLE "QualityCase" ADD COLUMN "findingId" UUID;
CREATE UNIQUE INDEX "QualityCase_findingId_spaceId_key" ON "QualityCase"("findingId", "spaceId");
ALTER TABLE "QualityCase"
    ADD CONSTRAINT "QualityCase_findingId_spaceId_fkey" FOREIGN KEY ("findingId", "spaceId")
        REFERENCES "InternalAuditFinding"("id", "spaceId") ON DELETE RESTRICT ON UPDATE NO ACTION,
    ADD CONSTRAINT "QualityCase_finding_source_check" CHECK ("findingId" IS NULL OR "source" = 'İç denetim');

COMMIT;
