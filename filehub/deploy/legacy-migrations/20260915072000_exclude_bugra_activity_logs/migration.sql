BEGIN;

LOCK TABLE "User" IN SHARE MODE;
LOCK TABLE "ActivityLog" IN ACCESS EXCLUSIVE MODE;

DROP TRIGGER IF EXISTS activity_log_append_only ON "ActivityLog";

DELETE FROM "ActivityLog"
WHERE "userId" = (
  SELECT "id"
  FROM "User"
  WHERE "username" = 'bugra.korucu'
);

CREATE TRIGGER activity_log_append_only
BEFORE UPDATE OR DELETE ON "ActivityLog"
FOR EACH ROW
EXECUTE FUNCTION prevent_activity_log_mutation();

DROP TRIGGER IF EXISTS activity_log_exclude_fyodor ON "ActivityLog";
DROP TRIGGER IF EXISTS activity_log_exclude_protected_system_admins ON "ActivityLog";

CREATE OR REPLACE FUNCTION prevent_protected_system_admin_activity_log_insert()
RETURNS trigger AS $$
BEGIN
  IF NEW."userId" IS NOT NULL AND EXISTS (
    SELECT 1
    FROM "User"
    WHERE "id" = NEW."userId"
      AND "username" IN ('fyodor.dostoyevski', 'bugra.korucu')
  ) THEN
    RAISE EXCEPTION 'Protected system administrator activity must not be logged';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER activity_log_exclude_protected_system_admins
BEFORE INSERT ON "ActivityLog"
FOR EACH ROW
EXECUTE FUNCTION prevent_protected_system_admin_activity_log_insert();

DROP FUNCTION IF EXISTS prevent_fyodor_activity_log_insert();

COMMIT;
