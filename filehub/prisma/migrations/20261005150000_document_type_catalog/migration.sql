CREATE TABLE "DocumentTypeDefinition" (
  "id" UUID PRIMARY KEY,
  "name" VARCHAR(80) NOT NULL UNIQUE,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "currentVersion" INTEGER NOT NULL DEFAULT 1 CHECK ("currentVersion" > 0),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "DocumentTypeSchema" (
  "id" UUID PRIMARY KEY,
  "typeId" UUID NOT NULL REFERENCES "DocumentTypeDefinition"("id") ON DELETE RESTRICT,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "fields" JSONB NOT NULL CHECK (jsonb_typeof("fields") = 'array'),
  "createdById" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CONSTRAINT "DocumentTypeSchema_typeId_version_key" UNIQUE ("typeId", "version")
);
ALTER TABLE "Document" ADD COLUMN "typeSchemaId" UUID REFERENCES "DocumentTypeSchema"("id") ON DELETE RESTRICT,
  ADD COLUMN "dynamicMetadata" JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof("dynamicMetadata") = 'object');
ALTER TABLE "DocumentVersion" ADD COLUMN "typeSchemaId" UUID REFERENCES "DocumentTypeSchema"("id") ON DELETE RESTRICT;
-- Preserve all existing labels and snapshots; built-in types become ordinary empty version-one schemas.
INSERT INTO "DocumentTypeDefinition" ("id", "name", "updatedAt")
SELECT gen_random_uuid(), name, timezone('utc', now()) FROM (
  SELECT unnest(ARRAY['Sözleşme','Kalite sertifikası','Teknik çizim','Fatura','Personel belgesi','Satın alma talebi','Prosedür','Yazışma','Diğer']) AS name
  UNION SELECT "type" FROM "Document"
  UNION SELECT "metadata"->>'type' FROM "DocumentVersion" WHERE "metadata"->>'type' IS NOT NULL
) labels;
INSERT INTO "DocumentTypeSchema" ("id", "typeId", "version", "fields") SELECT gen_random_uuid(), "id", 1, '[]' FROM "DocumentTypeDefinition";
UPDATE "Document" d SET "typeSchemaId" = s."id" FROM "DocumentTypeSchema" s JOIN "DocumentTypeDefinition" t ON t."id" = s."typeId" WHERE t."name" = d."type";
UPDATE "DocumentVersion" v SET "typeSchemaId" = s."id" FROM "DocumentTypeSchema" s JOIN "DocumentTypeDefinition" t ON t."id" = s."typeId" WHERE t."name" = v."metadata"->>'type';
-- Containment queries can use this index; dynamic values are never automatically copied into full-text search.
CREATE INDEX "Document_dynamicMetadata_gin" ON "Document" USING GIN ("dynamicMetadata" jsonb_path_ops);
CREATE FUNCTION protect_document_type_schema() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Document type schemas are immutable'; END; $$;
CREATE TRIGGER "DocumentTypeSchema_immutable" BEFORE UPDATE OR DELETE ON "DocumentTypeSchema" FOR EACH ROW EXECUTE FUNCTION protect_document_type_schema();
