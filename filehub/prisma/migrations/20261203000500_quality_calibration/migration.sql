CREATE TABLE "QualityDevice" (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), "spaceId" UUID NOT NULL REFERENCES "SharedSpace"(id),
  name VARCHAR(160) NOT NULL, serial VARCHAR(100) NOT NULL, location VARCHAR(160) NOT NULL,
  "ownerId" UUID NOT NULL REFERENCES "User"(id), unit VARCHAR(40) NOT NULL,
  "lowerLimit" NUMERIC(16,6) NOT NULL, "upperLimit" NUMERIC(16,6) NOT NULL,
  "intervalDays" INTEGER NOT NULL CHECK ("intervalDays" BETWEEN 1 AND 3650), "firstDueOn" DATE NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ("lowerLimit" <= "upperLimit"), UNIQUE ("spaceId",serial), UNIQUE (id,"spaceId")
);
CREATE UNIQUE INDEX "QualityCase_id_spaceId_key" ON "QualityCase"(id,"spaceId");
CREATE TABLE "QualityCalibration" (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), "spaceId" UUID NOT NULL, "deviceId" UUID NOT NULL,
  "measuredOn" DATE NOT NULL, value NUMERIC(16,6) NOT NULL, "withinLimits" BOOLEAN NOT NULL,
  "useDecision" VARCHAR(8) NOT NULL CHECK ("useDecision" IN ('USE','HOLD') AND ("withinLimits" OR "useDecision"='HOLD')),
  note VARCHAR(1500) NOT NULL, "nextDueOn" DATE NOT NULL CHECK ("nextDueOn" > "measuredOn"),
  "certificateId" UUID NOT NULL REFERENCES "DocumentVersion"(id), "actorId" UUID NOT NULL REFERENCES "User"(id),
  "caseId" UUID UNIQUE, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY ("deviceId","spaceId") REFERENCES "QualityDevice"(id,"spaceId") ON DELETE RESTRICT,
  FOREIGN KEY ("caseId","spaceId") REFERENCES "QualityCase"(id,"spaceId") ON DELETE RESTRICT
);
CREATE INDEX "QualityCalibration_deviceId_measuredOn_createdAt_idx" ON "QualityCalibration" ("deviceId","measuredOn","createdAt");
CREATE FUNCTION filehub_calibration_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - 'caseId') = (to_jsonb(OLD) - 'caseId')
      AND (OLD."caseId" IS NULL OR NEW."caseId" IS NOT DISTINCT FROM OLD."caseId") THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'Recorded calibration history is immutable' USING ERRCODE='23514';
END $$;
CREATE TRIGGER immutable_calibration BEFORE UPDATE OR DELETE ON "QualityCalibration" FOR EACH ROW EXECUTE FUNCTION filehub_calibration_history_immutable();
