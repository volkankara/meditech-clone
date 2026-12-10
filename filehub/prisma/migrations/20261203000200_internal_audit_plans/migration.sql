BEGIN;

-- Existing standalone findings keep all five planning fields NULL.
ALTER TABLE "InternalAuditFinding" ADD COLUMN     "assigneeId" UUID,
ADD COLUMN     "checklistVersionId" UUID,
ADD COLUMN     "dueAt" DATE,
ADD COLUMN     "planId" UUID,
ADD COLUMN     "questionPosition" INTEGER;

-- CreateTable
CREATE TABLE "AuditChecklist" (
    "id" UUID NOT NULL,
    "spaceId" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,

    CONSTRAINT "AuditChecklist_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditChecklistVersion" (
    "id" UUID NOT NULL,
    "checklistId" UUID NOT NULL,
    "spaceId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "publishedById" UUID NOT NULL,
    "questionCount" INTEGER NOT NULL CHECK ("questionCount" BETWEEN 1 AND 100),
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditChecklistVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditChecklistQuestion" (
    "versionId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "text" VARCHAR(500) NOT NULL,

    CONSTRAINT "AuditChecklistQuestion_pkey" PRIMARY KEY ("versionId","position")
);

-- CreateTable
CREATE TABLE "InternalAuditPlan" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "spaceId" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "scope" VARCHAR(2000) NOT NULL,
    "scheduledOn" DATE NOT NULL,
    "auditorId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checklistVersionId" UUID NOT NULL,

    CONSTRAINT "InternalAuditPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditChecklist_spaceId_title_idx" ON "AuditChecklist"("spaceId", "title");

-- CreateIndex
CREATE UNIQUE INDEX "AuditChecklist_id_spaceId_key" ON "AuditChecklist"("id", "spaceId");

-- CreateIndex
CREATE UNIQUE INDEX "AuditChecklistVersion_checklistId_sequence_key" ON "AuditChecklistVersion"("checklistId", "sequence");

-- CreateIndex
CREATE UNIQUE INDEX "AuditChecklistVersion_id_spaceId_key" ON "AuditChecklistVersion"("id", "spaceId");

-- CreateIndex
CREATE UNIQUE INDEX "InternalAuditPlan_number_key" ON "InternalAuditPlan"("number");

-- CreateIndex
CREATE INDEX "InternalAuditPlan_spaceId_scheduledOn_number_idx" ON "InternalAuditPlan"("spaceId", "scheduledOn", "number");

-- CreateIndex
CREATE UNIQUE INDEX "audit_plan_id_space_version_key" ON "InternalAuditPlan"("id", "spaceId", "checklistVersionId");

-- CreateIndex
CREATE INDEX "InternalAuditFinding_planId_number_idx" ON "InternalAuditFinding"("planId", "number");

-- AddForeignKey
ALTER TABLE "AuditChecklist" ADD CONSTRAINT "AuditChecklist_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditChecklistVersion" ADD CONSTRAINT "AuditChecklistVersion_checklistId_spaceId_fkey" FOREIGN KEY ("checklistId", "spaceId") REFERENCES "AuditChecklist"("id", "spaceId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AuditChecklistVersion" ADD CONSTRAINT "AuditChecklistVersion_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditChecklistQuestion" ADD CONSTRAINT "AuditChecklistQuestion_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "AuditChecklistVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternalAuditPlan" ADD CONSTRAINT "InternalAuditPlan_checklistVersionId_spaceId_fkey" FOREIGN KEY ("checklistVersionId", "spaceId") REFERENCES "AuditChecklistVersion"("id", "spaceId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "InternalAuditPlan" ADD CONSTRAINT "InternalAuditPlan_auditorId_fkey" FOREIGN KEY ("auditorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternalAuditPlan" ADD CONSTRAINT "InternalAuditPlan_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternalAuditFinding" ADD CONSTRAINT "InternalAuditFinding_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InternalAuditFinding" ADD CONSTRAINT "audit_finding_plan_fkey" FOREIGN KEY ("planId", "spaceId", "checklistVersionId") REFERENCES "InternalAuditPlan"("id", "spaceId", "checklistVersionId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "InternalAuditFinding" ADD CONSTRAINT "audit_finding_question_fkey" FOREIGN KEY ("checklistVersionId", "questionPosition") REFERENCES "AuditChecklistQuestion"("versionId", "position") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "InternalAuditFinding" ADD CONSTRAINT "audit_finding_planning_context_check"
    CHECK (num_nonnulls("planId", "checklistVersionId", "questionPosition", "assigneeId", "dueAt") IN (0, 5));
ALTER TABLE "AuditChecklistVersion" ADD CHECK ("sequence" > 0);
ALTER TABLE "AuditChecklistQuestion" ADD CHECK ("position" BETWEEN 1 AND 100 AND length(trim("text")) > 0);

CREATE FUNCTION protect_published_audit_checklist() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Published audit questions and revisions are immutable' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER immutable_audit_checklist_version BEFORE UPDATE OR DELETE ON "AuditChecklistVersion"
    FOR EACH ROW EXECUTE FUNCTION protect_published_audit_checklist();
CREATE TRIGGER immutable_audit_checklist_question BEFORE UPDATE OR DELETE ON "AuditChecklistQuestion"
    FOR EACH ROW EXECUTE FUNCTION protect_published_audit_checklist();

-- All positions in a published revision are occupied at commit, so a later insert cannot extend it.
CREATE FUNCTION validate_audit_question_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW."position" > (SELECT "questionCount" FROM "AuditChecklistVersion" WHERE id = NEW."versionId") THEN
        RAISE EXCEPTION 'Question position exceeds the published length' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER audit_question_in_range BEFORE INSERT ON "AuditChecklistQuestion"
    FOR EACH ROW EXECUTE FUNCTION validate_audit_question_position();

CREATE FUNCTION validate_audit_checklist_size() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (SELECT count(*) FROM "AuditChecklistQuestion" WHERE "versionId" = NEW.id) <> NEW."questionCount" THEN
        RAISE EXCEPTION 'Published checklist must contain every question' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER audit_checklist_has_all_questions AFTER INSERT ON "AuditChecklistVersion"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION validate_audit_checklist_size();

CREATE TABLE "AuditFindingPhoto" (
    "findingId" UUID NOT NULL REFERENCES "InternalAuditFinding"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "versionId" UUID NOT NULL REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "addedById" UUID NOT NULL REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("findingId", "versionId")
);
CREATE INDEX "AuditFindingPhoto_versionId_idx" ON "AuditFindingPhoto"("versionId");

COMMIT;
