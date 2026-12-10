BEGIN;

ALTER TABLE "QualityCase" ADD COLUMN "complaintId" UUID;

CREATE TABLE "CustomerComplaint" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "spaceId" UUID NOT NULL,
    "company" VARCHAR(250) NOT NULL,
    "erpCompanyId" UUID,
    "erpSource" VARCHAR(10),
    "erpTenantId" UUID,
    "referenceKind" VARCHAR(10) NOT NULL,
    "reference" VARCHAR(160) NOT NULL,
    "channel" VARCHAR(20) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "receivedOn" DATE NOT NULL,
    "responseDueOn" DATE NOT NULL,
    "reporterId" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerComplaint_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ComplaintTeamMember" (
    "complaintId" UUID NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "ComplaintTeamMember_pkey" PRIMARY KEY ("complaintId","userId")
);

CREATE TABLE "ComplaintEvent" (
    "id" UUID NOT NULL,
    "complaintId" UUID NOT NULL,
    "kind" VARCHAR(12) NOT NULL,
    "note" VARCHAR(4000) NOT NULL,
    "respondedOn" DATE,
    "evidenceVersionId" UUID,
    "actorId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ComplaintEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CustomerComplaint_number_key" ON "CustomerComplaint"("number");

CREATE INDEX "CustomerComplaint_spaceId_number_idx" ON "CustomerComplaint"("spaceId", "number");

CREATE INDEX "CustomerComplaint_spaceId_responseDueOn_idx" ON "CustomerComplaint"("spaceId", "responseDueOn");

CREATE UNIQUE INDEX "CustomerComplaint_id_spaceId_key" ON "CustomerComplaint"("id", "spaceId");

CREATE INDEX "ComplaintEvent_complaintId_kind_respondedOn_idx" ON "ComplaintEvent"("complaintId", "kind", "respondedOn");

CREATE INDEX "ComplaintEvent_complaintId_createdAt_idx" ON "ComplaintEvent"("complaintId", "createdAt");

CREATE UNIQUE INDEX "QualityCase_complaintId_spaceId_key" ON "QualityCase"("complaintId", "spaceId");

ALTER TABLE "CustomerComplaint" ADD CONSTRAINT "CustomerComplaint_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CustomerComplaint" ADD CONSTRAINT "CustomerComplaint_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CustomerComplaint" ADD CONSTRAINT "CustomerComplaint_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ComplaintTeamMember" ADD CONSTRAINT "ComplaintTeamMember_complaintId_fkey" FOREIGN KEY ("complaintId") REFERENCES "CustomerComplaint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ComplaintTeamMember" ADD CONSTRAINT "ComplaintTeamMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ComplaintEvent" ADD CONSTRAINT "ComplaintEvent_complaintId_fkey" FOREIGN KEY ("complaintId") REFERENCES "CustomerComplaint"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ComplaintEvent" ADD CONSTRAINT "ComplaintEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ComplaintEvent" ADD CONSTRAINT "ComplaintEvent_evidenceVersionId_fkey" FOREIGN KEY ("evidenceVersionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "QualityCase" ADD CONSTRAINT "QualityCase_complaintId_spaceId_fkey" FOREIGN KEY ("complaintId", "spaceId") REFERENCES "CustomerComplaint"("id", "spaceId") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE "CustomerComplaint"
    ADD CONSTRAINT complaint_dates CHECK ("receivedOn" <= "responseDueOn"),
    ADD CONSTRAINT complaint_reference CHECK ("referenceKind" IN ('PROJECT', 'PRODUCT')),
    ADD CONSTRAINT complaint_channel CHECK (channel IN ('EMAIL', 'PHONE', 'PORTAL', 'MEETING', 'OTHER')),
    ADD CONSTRAINT complaint_erp_identity CHECK (
        num_nonnulls("erpCompanyId", "erpSource", "erpTenantId") IN (0, 3)
        AND ("erpSource" IS NULL OR "erpSource" IN ('COMPANY', 'CUSTOMER', 'SUPPLIER'))
    );
ALTER TABLE "QualityCase" ADD CONSTRAINT complaint_case_source
    CHECK ("complaintId" IS NULL OR (source = 'Müşteri şikâyeti' AND "findingId" IS NULL AND "versionId" IS NULL));
ALTER TABLE "ComplaintEvent" ADD CONSTRAINT complaint_event_fields
    CHECK (kind IN ('RESPONSE', 'NOTE', 'RESOLUTION') AND ((kind = 'RESPONSE') = ("respondedOn" IS NOT NULL)));
CREATE UNIQUE INDEX complaint_one_direct_resolution ON "ComplaintEvent" ("complaintId") WHERE kind = 'RESOLUTION';

CREATE FUNCTION protect_complaint_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Şikâyet geçmişi yalnızca yeni kayıt eklenerek güncellenebilir.' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER complaint_event_history BEFORE UPDATE OR DELETE ON "ComplaintEvent"
    FOR EACH ROW EXECUTE FUNCTION protect_complaint_event();

COMMIT;
