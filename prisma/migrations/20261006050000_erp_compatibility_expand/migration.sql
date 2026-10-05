-- Structure-only bridge for the local DMS chain and the older ERP-enabled server.
-- Historical server migrations are archived outside prisma/migrations; their data rewrites and
-- named-user privileges/audit exclusions are deliberately NOT replayed here.
BEGIN;

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "erpUserId" UUID,
  ADD COLUMN IF NOT EXISTS "erpTenantId" UUID,
  ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "Session" ADD COLUMN IF NOT EXISTS "reauthenticatedAt" TIMESTAMP(3);

ALTER TYPE "UploadStatus" ADD VALUE IF NOT EXISTS 'FINALIZING' AFTER 'PAUSED';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = current_schema() AND t.typname = 'UploadConflictStrategy') THEN
    CREATE TYPE "UploadConflictStrategy" AS ENUM ('FAIL', 'REPLACE');
  END IF;
END;
$$;
ALTER TABLE "UploadSession" ADD COLUMN IF NOT EXISTS "conflictStrategy" "UploadConflictStrategy" NOT NULL DEFAULT 'FAIL';

CREATE TABLE IF NOT EXISTS "ErpSsoGrant" (
  "jti" VARCHAR(100) NOT NULL,
  "userId" UUID NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT timezone('utc', now()),
  "ipAddress" VARCHAR(64),
  CONSTRAINT "ErpSsoGrant_pkey" PRIMARY KEY ("jti"),
  CONSTRAINT "ErpSsoGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- IF NOT EXISTS alone is not a compatibility check. Reject incompatible partial structures
-- before accepting an old server/new installation; the surrounding transaction rolls back DDL.
DO $$
DECLARE required RECORD; actual RECORD; relation_oid OID; labels TEXT[];
BEGIN
  FOR required IN SELECT * FROM (VALUES
    ('User', 'erpUserId', 'uuid', false),
    ('User', 'erpTenantId', 'uuid', false),
    ('User', 'deletedAt', 'timestamp(3) without time zone', false),
    ('Session', 'reauthenticatedAt', 'timestamp(3) without time zone', false),
    ('UploadSession', 'conflictStrategy', '"UploadConflictStrategy"', true),
    ('ErpSsoGrant', 'jti', 'character varying(100)', true),
    ('ErpSsoGrant', 'userId', 'uuid', true),
    ('ErpSsoGrant', 'expiresAt', 'timestamp(3) without time zone', true),
    ('ErpSsoGrant', 'createdAt', 'timestamp(3) without time zone', true),
    ('ErpSsoGrant', 'ipAddress', 'character varying(64)', false)
  ) AS expected(table_name, column_name, type_name, not_null)
  LOOP
    relation_oid := to_regclass(format('%I.%I', current_schema(), required.table_name));
    SELECT format_type(a.atttypid, a.atttypmod) AS type_name, a.attnotnull AS not_null,
      a.attgenerated AS generated, a.attidentity AS identity_column,
      t.typname AS base_type_name, n.nspname AS type_schema,
      (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d WHERE d.adrelid = a.attrelid AND d.adnum = a.attnum) AS default_value
      INTO actual FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE a.attrelid = relation_oid AND a.attname = required.column_name AND a.attnum > 0 AND NOT a.attisdropped;
    IF actual IS NULL OR actual.not_null IS DISTINCT FROM required.not_null OR actual.generated <> '' OR actual.identity_column <> ''
      OR (required.column_name = 'conflictStrategy' AND (actual.base_type_name <> 'UploadConflictStrategy' OR actual.type_schema <> current_schema()))
      OR (required.column_name <> 'conflictStrategy' AND actual.type_name <> required.type_name) THEN
      RAISE EXCEPTION 'ERP compatibility mismatch: %.% type/nullability', required.table_name, required.column_name;
    END IF;
    IF required.column_name = 'conflictStrategy' THEN
      IF actual.default_value IS NULL OR actual.default_value <> format('%L::%s', 'FAIL', actual.type_name) THEN
        RAISE EXCEPTION 'ERP compatibility mismatch: UploadSession.conflictStrategy default';
      END IF;
    ELSIF required.column_name <> 'createdAt' AND actual.default_value IS NOT NULL THEN
      RAISE EXCEPTION 'ERP compatibility mismatch: %.% unexpected default', required.table_name, required.column_name;
    END IF;
  END LOOP;
  SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) INTO labels
    FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = current_schema() AND t.typname = 'UploadConflictStrategy';
  IF labels IS DISTINCT FROM ARRAY['FAIL', 'REPLACE']::text[] THEN RAISE EXCEPTION 'ERP compatibility mismatch: UploadConflictStrategy labels'; END IF;
  -- The legacy server appended FINALIZING; local installs position it beside PAUSED.
  -- Enum order has no workflow meaning, so validate the exact set without rewriting it.
  SELECT array_agg(e.enumlabel::text ORDER BY e.enumlabel) INTO labels
    FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = current_schema() AND t.typname = 'UploadStatus';
  IF labels IS DISTINCT FROM ARRAY['CANCELLED', 'COMPLETED', 'EXPIRED', 'FAILED', 'FINALIZING', 'PAUSED', 'PENDING', 'UPLOADING']::text[] THEN RAISE EXCEPTION 'ERP compatibility mismatch: UploadStatus labels'; END IF;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS "User_erpUserId_key" ON "User"("erpUserId");
CREATE INDEX IF NOT EXISTS "User_deletedAt_idx" ON "User"("deletedAt");
CREATE INDEX IF NOT EXISTS "ErpSsoGrant_expiresAt_idx" ON "ErpSsoGrant"("expiresAt");
CREATE INDEX IF NOT EXISTS "ErpSsoGrant_userId_createdAt_idx" ON "ErpSsoGrant"("userId", "createdAt");

DO $$
DECLARE required RECORD; actual RECORD; user_oid OID; grant_oid OID; user_id SMALLINT; grant_user SMALLINT; grant_jti SMALLINT;
BEGIN
  FOR required IN SELECT * FROM (VALUES
    ('User_erpUserId_key', 'User', ARRAY['erpUserId']::text[], true),
    ('User_deletedAt_idx', 'User', ARRAY['deletedAt']::text[], false),
    ('ErpSsoGrant_expiresAt_idx', 'ErpSsoGrant', ARRAY['expiresAt']::text[], false),
    ('ErpSsoGrant_userId_createdAt_idx', 'ErpSsoGrant', ARRAY['userId', 'createdAt']::text[], false)
  ) AS expected(index_name, table_name, columns, unique_index)
  LOOP
    SELECT i.indisvalid AS valid, i.indisready AS ready, i.indisunique AS unique_index,
      i.indpred IS NULL AND i.indexprs IS NULL AS plain, m.amname AS method,
      COALESCE((to_jsonb(i)->>'indnullsnotdistinct')::boolean, false) AS nulls_not_distinct,
      i.indnatts = i.indnkeyatts AS no_included_columns,
      i.indrelid = to_regclass(format('%I.%I', current_schema(), required.table_name)) AS correct_table,
      ARRAY(SELECT a.attname::text FROM unnest(i.indkey::smallint[]) WITH ORDINALITY k(attnum, position)
        JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum ORDER BY k.position) AS columns
      INTO actual FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_am m ON m.oid = c.relam
      WHERE i.indexrelid = to_regclass(format('%I.%I', current_schema(), required.index_name));
    IF actual IS NULL OR NOT actual.valid OR NOT actual.ready OR NOT actual.plain OR NOT actual.correct_table OR NOT actual.no_included_columns
      OR actual.method <> 'btree' OR actual.nulls_not_distinct OR actual.unique_index IS DISTINCT FROM required.unique_index OR actual.columns IS DISTINCT FROM required.columns THEN
      RAISE EXCEPTION 'ERP compatibility mismatch: index %', required.index_name;
    END IF;
  END LOOP;
  user_oid := to_regclass(format('%I.%I', current_schema(), 'User'));
  grant_oid := to_regclass(format('%I.%I', current_schema(), 'ErpSsoGrant'));
  SELECT attnum INTO user_id FROM pg_attribute WHERE attrelid = user_oid AND attname = 'id';
  SELECT attnum INTO grant_user FROM pg_attribute WHERE attrelid = grant_oid AND attname = 'userId';
  SELECT attnum INTO grant_jti FROM pg_attribute WHERE attrelid = grant_oid AND attname = 'jti';
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = grant_oid AND contype = 'p' AND conkey = ARRAY[grant_jti]::smallint[] AND convalidated AND NOT condeferrable) THEN
    RAISE EXCEPTION 'ERP compatibility mismatch: ErpSsoGrant primary key';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = grant_oid AND contype = 'f' AND confrelid = user_oid AND conkey = ARRAY[grant_user]::smallint[] AND confkey = ARRAY[user_id]::smallint[] AND confupdtype = 'c' AND confdeltype = 'c' AND convalidated AND NOT condeferrable) THEN
    RAISE EXCEPTION 'ERP compatibility mismatch: ErpSsoGrant user foreign key';
  END IF;
END;
$$;

-- Normalize defaults for future writes only; old timestamps and every existing row remain intact.
ALTER TABLE "ErpSsoGrant" ALTER COLUMN "createdAt" SET DEFAULT timezone('utc', now());
COMMIT;
