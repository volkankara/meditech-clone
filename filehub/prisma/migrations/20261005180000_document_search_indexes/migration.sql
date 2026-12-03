-- Search projection only: document identifiers, snapshots and version content are not rewritten.
-- PostgreSQL must include ICU and pg_trgm. Use the same Unicode case/decomposition/mark-folding rules as JS.
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
CREATE OR REPLACE FUNCTION dms_normalize_search(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN replace(regexp_replace(normalize(lower(value COLLATE "und-x-icu"), NFKD), U&'[\0300-\036f]', '', 'g'), 'ı', 'i');
CREATE OR REPLACE FUNCTION dms_document_search(title text, number text, project text, company text, tags text, type text, department text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN dms_normalize_search(coalesce(title, '') || ' ' || coalesce(number, '') || ' ' || coalesce(project, '') || ' ' || coalesce(company, '') || ' ' || coalesce(tags, '') || ' ' || coalesce(type, '') || ' ' || coalesce(department, ''));
CREATE INDEX "Document_metadata_search_trgm_idx" ON "Document" USING GIN
  (dms_document_search("title", "number", "project", "company", "tags", "type", "codeDepartment") public.gin_trgm_ops) WHERE "deletedAt" IS NULL;
CREATE INDEX "DocumentPage_searchText_trgm_idx" ON "DocumentPage" USING GIN ("searchText" public.gin_trgm_ops);
CREATE INDEX "Document_visible_order_idx" ON "Document" ("updatedAt" DESC, "id" DESC) WHERE "deletedAt" IS NULL;
CREATE INDEX "Document_space_visible_order_idx" ON "Document" ("spaceId", "updatedAt" DESC, "id" DESC) WHERE "deletedAt" IS NULL;
CREATE INDEX "Document_type_schema_idx" ON "Document" ("typeSchemaId") WHERE "deletedAt" IS NULL;
CREATE INDEX "User_dms_owner_search_idx" ON "User" USING GIN (dms_normalize_search("username" || ' ' || "displayName") public.gin_trgm_ops);
CREATE INDEX "SharedSpace_dms_department_search_idx" ON "SharedSpace" USING GIN (dms_normalize_search(coalesce("department", '')) public.gin_trgm_ops);
