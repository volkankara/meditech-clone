CREATE TABLE "DocumentCodeDefinition" (
  "id" UUID PRIMARY KEY, "name" VARCHAR(100) NOT NULL,
  "typeId" UUID UNIQUE REFERENCES "DocumentTypeDefinition"("id") ON DELETE RESTRICT,
  "active" BOOLEAN NOT NULL DEFAULT true, "currentVersion" INTEGER NOT NULL DEFAULT 1 CHECK ("currentVersion" > 0),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()), "updatedAt" TIMESTAMP(3) NOT NULL,
  CHECK ("typeId" IS NOT NULL OR "active")
);
CREATE UNIQUE INDEX "DocumentCodeDefinition_single_default" ON "DocumentCodeDefinition" ((true)) WHERE "typeId" IS NULL;
CREATE TABLE "DocumentCodeSchema" (
  "id" UUID PRIMARY KEY, "definitionId" UUID NOT NULL REFERENCES "DocumentCodeDefinition"("id") ON DELETE RESTRICT,
  "version" INTEGER NOT NULL CHECK ("version" > 0), "configuration" JSONB NOT NULL CHECK (jsonb_typeof("configuration") = 'object'),
  "createdById" UUID, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT "DocumentCodeSchema_definitionId_version_key" UNIQUE ("definitionId", "version")
);
CREATE TABLE "DocumentCodeCounter" (
  "key" CHAR(64) PRIMARY KEY, "template" VARCHAR(80) NOT NULL,
  "value" BIGINT NOT NULL CHECK ("value" BETWEEN 1 AND 999999999999)
);
CREATE TABLE "DocumentCodeAllocation" (
  "number" VARCHAR(80) PRIMARY KEY, "documentId" UUID,
  "schemaId" UUID REFERENCES "DocumentCodeSchema"("id") ON DELETE RESTRICT,
  "kind" VARCHAR(10) NOT NULL CHECK ("kind" IN ('AUTO','MANUAL','LEGACY')),
  "sequence" BIGINT, "counterKey" CHAR(64), "context" JSONB NOT NULL DEFAULT '{}', "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CHECK (("kind" = 'AUTO' AND "sequence" IS NOT NULL AND "sequence" BETWEEN 1 AND 999999999999 AND "counterKey" IS NOT NULL AND "schemaId" IS NOT NULL) OR ("kind" <> 'AUTO' AND "sequence" IS NULL AND "counterKey" IS NULL))
);
CREATE INDEX "DocumentCodeAllocation_documentId_idx" ON "DocumentCodeAllocation" ("documentId");
ALTER TABLE "Document" ADD COLUMN "codeSchemaId" UUID REFERENCES "DocumentCodeSchema"("id") ON DELETE RESTRICT,
  ADD COLUMN "codeDepartment" VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE "DocumentVersion" ADD COLUMN "codeSchemaId" UUID REFERENCES "DocumentCodeSchema"("id") ON DELETE RESTRICT;
CREATE INDEX "Document_number_idx" ON "Document" ("number");
-- Expand only: never rewrite old document numbers or historical metadata.
INSERT INTO "DocumentCodeAllocation" ("number", "documentId", "kind")
SELECT number, CASE WHEN count(DISTINCT document_id) = 1 THEN min(document_id)::uuid ELSE NULL END, 'LEGACY'
FROM (
  SELECT "number" AS number, "id"::text AS document_id FROM "Document"
  UNION SELECT "metadata"->>'number', "documentId"::text FROM "DocumentVersion" WHERE coalesce("metadata"->>'number', '') <> ''
) old_codes GROUP BY number;
WITH definition AS (
  INSERT INTO "DocumentCodeDefinition" ("id", "name", "updatedAt") VALUES (gen_random_uuid(), 'Kurumsal varsayılan', timezone('utc', now())) RETURNING "id"
)
INSERT INTO "DocumentCodeSchema" ("id", "definitionId", "version", "configuration")
SELECT gen_random_uuid(), "id", 1, '{"segments":[{"kind":"LITERAL","value":"BRY"},{"kind":"YEAR"},{"kind":"SEQUENCE","width":6}],"separator":"-","manualPolicy":"ALLOW","requireManualReason":false}' FROM definition;
CREATE FUNCTION protect_document_code_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Document code schemas and allocations are immutable'; END; $$;
CREATE TRIGGER "DocumentCodeSchema_immutable" BEFORE UPDATE OR DELETE ON "DocumentCodeSchema" FOR EACH ROW EXECUTE FUNCTION protect_document_code_record();
CREATE TRIGGER "DocumentCodeAllocation_immutable" BEFORE UPDATE OR DELETE ON "DocumentCodeAllocation" FOR EACH ROW EXECUTE FUNCTION protect_document_code_record();
