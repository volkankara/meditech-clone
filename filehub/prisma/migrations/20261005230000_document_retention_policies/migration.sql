-- Expand only. No backfill, job scheduling or physical deletion is authorized by this migration.
CREATE TABLE "RetentionPolicy" (
  "id" UUID PRIMARY KEY,
  "name" VARCHAR(120) NOT NULL,
  "typeId" UUID NOT NULL REFERENCES "DocumentTypeDefinition"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "active" BOOLEAN NOT NULL DEFAULT false,
  "currentVersion" INTEGER NOT NULL DEFAULT 1 CHECK ("currentVersion" > 0)
);
CREATE UNIQUE INDEX "RetentionPolicy_name_key" ON "RetentionPolicy"("name");
CREATE UNIQUE INDEX "RetentionPolicy_typeId_key" ON "RetentionPolicy"("typeId");
CREATE TABLE "RetentionPolicySchema" (
  "id" UUID PRIMARY KEY,
  "policyId" UUID NOT NULL REFERENCES "RetentionPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "version" INTEGER NOT NULL CHECK ("version" > 0),
  "basis" VARCHAR(24) NOT NULL CHECK ("basis" IN ('CREATED', 'RECEIVED', 'PUBLISHED', 'DOCUMENT_DATE')),
  "disposition" VARCHAR(24) NOT NULL CHECK ("disposition" IN ('REVIEW', 'PERMANENT')),
  "retentionDays" INTEGER,
  "requiredApprovals" INTEGER NOT NULL DEFAULT 2 CHECK ("requiredApprovals" BETWEEN 2 AND 5),
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  CHECK (("disposition" = 'PERMANENT' AND "retentionDays" IS NULL) OR ("disposition" = 'REVIEW' AND "retentionDays" IS NOT NULL AND "retentionDays" BETWEEN 1 AND 36500))
);
CREATE UNIQUE INDEX "RetentionPolicySchema_policyId_version_key" ON "RetentionPolicySchema"("policyId", "version");
ALTER TABLE "Document" ADD COLUMN "retentionSchemaId" UUID, ADD COLUMN "retentionStartAt" TIMESTAMP(3);
ALTER TABLE "Document" ADD CONSTRAINT "Document_retentionSchemaId_fkey" FOREIGN KEY ("retentionSchemaId") REFERENCES "RetentionPolicySchema"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE FUNCTION filehub_retention_schema_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Retention policy revisions are immutable';
END;
$$;
CREATE TRIGGER "RetentionPolicySchema_immutable" BEFORE UPDATE OR DELETE ON "RetentionPolicySchema" FOR EACH ROW EXECUTE FUNCTION filehub_retention_schema_immutable();
