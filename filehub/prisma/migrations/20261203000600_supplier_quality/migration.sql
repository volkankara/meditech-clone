CREATE TABLE "QualitySupplier" (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), "spaceId" UUID NOT NULL REFERENCES "SharedSpace"(id),
  name VARCHAR(250) NOT NULL, code VARCHAR(80) NOT NULL, "erpCompanyId" UUID, "erpTenantId" UUID, "erpSource" VARCHAR(20),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE ("spaceId",code), UNIQUE (id,"spaceId"),
  UNIQUE ("spaceId","erpTenantId","erpSource","erpCompanyId")
);
CREATE TABLE "SupplierRubric" (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), "spaceId" UUID NOT NULL REFERENCES "SharedSpace"(id), version INTEGER NOT NULL CHECK (version > 0),
  "validFrom" DATE NOT NULL, criteria JSONB NOT NULL, "approveAt" INTEGER NOT NULL, "conditionAt" INTEGER NOT NULL,
  CHECK ("conditionAt" >= 0 AND "conditionAt" < "approveAt" AND "approveAt" <= 100),
  "authorId" UUID NOT NULL REFERENCES "User"(id), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE ("spaceId",version), UNIQUE (id,"spaceId")
);
CREATE TABLE "SupplierAssessment" (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), "spaceId" UUID NOT NULL, "supplierId" UUID NOT NULL, "rubricId" UUID NOT NULL,
  "periodStart" DATE NOT NULL, "periodEnd" DATE NOT NULL, "decidedOn" DATE NOT NULL,
  scores JSONB NOT NULL, hundredths INTEGER NOT NULL CHECK (hundredths BETWEEN 0 AND 10000),
  decision VARCHAR(12) NOT NULL CHECK (decision IN ('APPROVED','CONDITIONAL','REJECTED')),
  note VARCHAR(2000) NOT NULL, "authorId" UUID NOT NULL REFERENCES "User"(id),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK ("periodStart"<="periodEnd" AND "periodEnd"<="decidedOn"),
  UNIQUE(id,"spaceId"), UNIQUE ("supplierId","periodStart","periodEnd"),
  FOREIGN KEY ("supplierId","spaceId") REFERENCES "QualitySupplier"(id,"spaceId"),
  FOREIGN KEY ("rubricId","spaceId") REFERENCES "SupplierRubric"(id,"spaceId")
);
CREATE INDEX "SupplierAssessment_spaceId_supplierId_decidedOn_idx" ON "SupplierAssessment" ("spaceId","supplierId","decidedOn");
CREATE TABLE "SupplierAssessmentCase" (
  "assessmentId" UUID NOT NULL, "caseId" UUID NOT NULL, "spaceId" UUID NOT NULL, PRIMARY KEY ("assessmentId","caseId"),
  FOREIGN KEY ("assessmentId","spaceId") REFERENCES "SupplierAssessment"(id,"spaceId"), FOREIGN KEY ("caseId","spaceId") REFERENCES "QualityCase"(id,"spaceId")
);
CREATE FUNCTION filehub_supplier_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Published supplier evaluation history is immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER immutable_rubric BEFORE UPDATE OR DELETE ON "SupplierRubric" FOR EACH ROW EXECUTE FUNCTION filehub_supplier_history_immutable();
CREATE TRIGGER immutable_assessment BEFORE UPDATE OR DELETE ON "SupplierAssessment" FOR EACH ROW EXECUTE FUNCTION filehub_supplier_history_immutable();
CREATE TRIGGER immutable_source BEFORE UPDATE OR DELETE ON "SupplierAssessmentCase" FOR EACH ROW EXECUTE FUNCTION filehub_supplier_history_immutable();
