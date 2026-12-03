-- Additive migration: existing identifiers, schema snapshots and file versions are preserved.
ALTER TABLE "Document" ADD COLUMN "externalNumber" VARCHAR(120) NOT NULL DEFAULT '', ADD COLUMN "externalIssuer" VARCHAR(250) NOT NULL DEFAULT '';
ALTER TABLE "DocumentTypeSchema" ADD COLUMN "formRules" JSONB NOT NULL DEFAULT '{}';
CREATE INDEX "Document_external_search_idx" ON "Document" USING gin (dms_normalize_search("externalNumber" || ' ' || "externalIssuer") public.gin_trgm_ops) WHERE "deletedAt" IS NULL AND ("externalNumber" <> '' OR "externalIssuer" <> '');
CREATE TABLE "DocumentTemplate" (
 "id" UUID PRIMARY KEY, "name" VARCHAR(120) NOT NULL, "active" BOOLEAN NOT NULL DEFAULT true,
 "currentVersion" INTEGER NOT NULL DEFAULT 1, "createdById" UUID NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "DocumentTemplateVersion" (
 "id" UUID PRIMARY KEY, "templateId" UUID NOT NULL REFERENCES "DocumentTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "version" INTEGER NOT NULL, "sourceVersionId" UUID NOT NULL REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "typeSchemaId" UUID NOT NULL REFERENCES "DocumentTypeSchema"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 "bindings" JSONB NOT NULL, "createdById" UUID NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "DocumentTemplateVersion_templateId_version_key" UNIQUE ("templateId", "version")
);
ALTER TABLE "DocumentVersion" ADD COLUMN "generatedFromId" UUID REFERENCES "DocumentTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE, ADD COLUMN "generationHash" CHAR(64);
CREATE FUNCTION protect_document_template_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Document template versions are immutable'; END; $$;
CREATE TRIGGER "DocumentTemplateVersion_immutable" BEFORE UPDATE OR DELETE ON "DocumentTemplateVersion" FOR EACH ROW EXECUTE FUNCTION protect_document_template_version();

INSERT INTO "DocumentTypeDefinition" ("id","name","active","currentVersion","updatedAt") VALUES (gen_random_uuid(),'Gelen evrak',true,1,timezone('utc',now())) ON CONFLICT ("name") DO NOTHING;
-- Only the untouched bootstrap catalogue receives a new default; configured types stay intact.
WITH target AS (
 SELECT d."id", d."currentVersion", s."id" AS schema_id FROM "DocumentTypeDefinition" d
 LEFT JOIN "DocumentTypeSchema" s ON s."typeId"=d."id" AND s."version"=d."currentVersion"
 WHERE d."name"='Gelen evrak' AND d."currentVersion"=1 AND d."active" AND (s."id" IS NULL OR s."fields"='[]'::jsonb)
), added AS (
 INSERT INTO "DocumentTypeSchema" ("id","typeId","version","fields","formRules")
 SELECT gen_random_uuid(),"id",CASE WHEN schema_id IS NULL THEN 1 ELSE 2 END,'[{"key": "subject", "label": "Konu", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}, {"key": "recipient", "label": "İlgili birim / kişi", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}]'::jsonb,'{"expiry": {"visible": false, "required": false}}'::jsonb FROM target
 RETURNING "typeId","version"
) UPDATE "DocumentTypeDefinition" d SET "currentVersion"=a."version" FROM added a WHERE d."id"=a."typeId";

INSERT INTO "DocumentTypeDefinition" ("id","name","active","currentVersion","updatedAt") VALUES (gen_random_uuid(),'Giden evrak',true,1,timezone('utc',now())) ON CONFLICT ("name") DO NOTHING;
-- Only the untouched bootstrap catalogue receives a new default; configured types stay intact.
WITH target AS (
 SELECT d."id", d."currentVersion", s."id" AS schema_id FROM "DocumentTypeDefinition" d
 LEFT JOIN "DocumentTypeSchema" s ON s."typeId"=d."id" AND s."version"=d."currentVersion"
 WHERE d."name"='Giden evrak' AND d."currentVersion"=1 AND d."active" AND (s."id" IS NULL OR s."fields"='[]'::jsonb)
), added AS (
 INSERT INTO "DocumentTypeSchema" ("id","typeId","version","fields","formRules")
 SELECT gen_random_uuid(),"id",CASE WHEN schema_id IS NULL THEN 1 ELSE 2 END,'[{"key": "subject", "label": "Konu", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}, {"key": "recipient", "label": "Muhatap kurum / kişi", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}]'::jsonb,'{"expiry": {"visible": false, "required": false}, "externalNumber": {"visible": false, "required": false}, "externalIssuer": {"visible": false, "required": false}}'::jsonb FROM target
 RETURNING "typeId","version"
) UPDATE "DocumentTypeDefinition" d SET "currentVersion"=a."version" FROM added a WHERE d."id"=a."typeId";

INSERT INTO "DocumentTypeDefinition" ("id","name","active","currentVersion","updatedAt") VALUES (gen_random_uuid(),'Teminat mektubu',true,1,timezone('utc',now())) ON CONFLICT ("name") DO NOTHING;
-- Only the untouched bootstrap catalogue receives a new default; configured types stay intact.
WITH target AS (
 SELECT d."id", d."currentVersion", s."id" AS schema_id FROM "DocumentTypeDefinition" d
 LEFT JOIN "DocumentTypeSchema" s ON s."typeId"=d."id" AND s."version"=d."currentVersion"
 WHERE d."name"='Teminat mektubu' AND d."currentVersion"=1 AND d."active" AND (s."id" IS NULL OR s."fields"='[]'::jsonb)
), added AS (
 INSERT INTO "DocumentTypeSchema" ("id","typeId","version","fields","formRules")
 SELECT gen_random_uuid(),"id",CASE WHEN schema_id IS NULL THEN 1 ELSE 2 END,'[{"key": "bank", "label": "Banka", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}, {"key": "amount", "label": "Teminat tutarı", "kind": "NUMBER", "required": false, "sensitive": true, "options": [], "maxLength": 250, "min": 0}, {"key": "currency", "label": "Para birimi", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}]'::jsonb,'{"project": {"visible": false, "required": false}}'::jsonb FROM target
 RETURNING "typeId","version"
) UPDATE "DocumentTypeDefinition" d SET "currentVersion"=a."version" FROM added a WHERE d."id"=a."typeId";

INSERT INTO "DocumentTypeDefinition" ("id","name","active","currentVersion","updatedAt") VALUES (gen_random_uuid(),'Sözleşme',true,1,timezone('utc',now())) ON CONFLICT ("name") DO NOTHING;
-- Only the untouched bootstrap catalogue receives a new default; configured types stay intact.
WITH target AS (
 SELECT d."id", d."currentVersion", s."id" AS schema_id FROM "DocumentTypeDefinition" d
 LEFT JOIN "DocumentTypeSchema" s ON s."typeId"=d."id" AND s."version"=d."currentVersion"
 WHERE d."name"='Sözleşme' AND d."currentVersion"=1 AND d."active" AND (s."id" IS NULL OR s."fields"='[]'::jsonb)
), added AS (
 INSERT INTO "DocumentTypeSchema" ("id","typeId","version","fields","formRules")
 SELECT gen_random_uuid(),"id",CASE WHEN schema_id IS NULL THEN 1 ELSE 2 END,'[{"key": "subject", "label": "Sözleşme konusu", "kind": "LONG_TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}, {"key": "start_date", "label": "Başlangıç tarihi", "kind": "DATE", "required": false, "sensitive": true, "options": [], "maxLength": 250}, {"key": "amount", "label": "Sözleşme tutarı", "kind": "NUMBER", "required": false, "sensitive": true, "options": [], "maxLength": 250, "min": 0}]'::jsonb,'{"externalIssuer": {"visible": false, "required": false}}'::jsonb FROM target
 RETURNING "typeId","version"
) UPDATE "DocumentTypeDefinition" d SET "currentVersion"=a."version" FROM added a WHERE d."id"=a."typeId";

INSERT INTO "DocumentTypeDefinition" ("id","name","active","currentVersion","updatedAt") VALUES (gen_random_uuid(),'Kalite sertifikası',true,1,timezone('utc',now())) ON CONFLICT ("name") DO NOTHING;
-- Only the untouched bootstrap catalogue receives a new default; configured types stay intact.
WITH target AS (
 SELECT d."id", d."currentVersion", s."id" AS schema_id FROM "DocumentTypeDefinition" d
 LEFT JOIN "DocumentTypeSchema" s ON s."typeId"=d."id" AND s."version"=d."currentVersion"
 WHERE d."name"='Kalite sertifikası' AND d."currentVersion"=1 AND d."active" AND (s."id" IS NULL OR s."fields"='[]'::jsonb)
), added AS (
 INSERT INTO "DocumentTypeSchema" ("id","typeId","version","fields","formRules")
 SELECT gen_random_uuid(),"id",CASE WHEN schema_id IS NULL THEN 1 ELSE 2 END,'[{"key": "product", "label": "Ürün / malzeme", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}, {"key": "standard", "label": "Standart", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}, {"key": "batch", "label": "Parti / seri numarası", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}]'::jsonb,'{"project": {"visible": false, "required": false}}'::jsonb FROM target
 RETURNING "typeId","version"
) UPDATE "DocumentTypeDefinition" d SET "currentVersion"=a."version" FROM added a WHERE d."id"=a."typeId";

INSERT INTO "DocumentTypeDefinition" ("id","name","active","currentVersion","updatedAt") VALUES (gen_random_uuid(),'Yazışma',true,1,timezone('utc',now())) ON CONFLICT ("name") DO NOTHING;
-- Only the untouched bootstrap catalogue receives a new default; configured types stay intact.
WITH target AS (
 SELECT d."id", d."currentVersion", s."id" AS schema_id FROM "DocumentTypeDefinition" d
 LEFT JOIN "DocumentTypeSchema" s ON s."typeId"=d."id" AND s."version"=d."currentVersion"
 WHERE d."name"='Yazışma' AND d."currentVersion"=1 AND d."active" AND (s."id" IS NULL OR s."fields"='[]'::jsonb)
), added AS (
 INSERT INTO "DocumentTypeSchema" ("id","typeId","version","fields","formRules")
 SELECT gen_random_uuid(),"id",CASE WHEN schema_id IS NULL THEN 1 ELSE 2 END,'[{"key": "subject", "label": "Konu", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}, {"key": "recipient", "label": "Muhatap", "kind": "TEXT", "required": false, "sensitive": true, "options": [], "maxLength": 250}]'::jsonb,'{"expiry": {"visible": false, "required": false}}'::jsonb FROM target
 RETURNING "typeId","version"
) UPDATE "DocumentTypeDefinition" d SET "currentVersion"=a."version" FROM added a WHERE d."id"=a."typeId";

INSERT INTO "DocumentTypeDefinition" ("id","name","active","currentVersion","updatedAt") VALUES (gen_random_uuid(),'Fatura',true,1,timezone('utc',now())) ON CONFLICT ("name") DO NOTHING;
-- Only the untouched bootstrap catalogue receives a new default; configured types stay intact.
WITH target AS (
 SELECT d."id", d."currentVersion", s."id" AS schema_id FROM "DocumentTypeDefinition" d
 LEFT JOIN "DocumentTypeSchema" s ON s."typeId"=d."id" AND s."version"=d."currentVersion"
 WHERE d."name"='Fatura' AND d."currentVersion"=1 AND d."active" AND (s."id" IS NULL OR s."fields"='[]'::jsonb)
), added AS (
 INSERT INTO "DocumentTypeSchema" ("id","typeId","version","fields","formRules")
 SELECT gen_random_uuid(),"id",CASE WHEN schema_id IS NULL THEN 1 ELSE 2 END,'[]'::jsonb,'{"expiry": {"visible": false, "required": false}}'::jsonb FROM target
 RETURNING "typeId","version"
) UPDATE "DocumentTypeDefinition" d SET "currentVersion"=a."version" FROM added a WHERE d."id"=a."typeId";
