BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION prevent_protected_system_admin_activity_log_insert()
RETURNS trigger AS $$
BEGIN
  IF NEW."userId" IS NOT NULL AND EXISTS (
    SELECT 1
    FROM "User"
    WHERE "id" = NEW."userId"
      AND "username" IN ('fyodor.dostoyevski', 'bugra.korucu', 'volkankara', 'sila.cakmak')
  ) THEN
    RAISE EXCEPTION 'Protected system administrator activity must not be logged';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS activity_log_exclude_protected_system_admins ON "ActivityLog";

CREATE TRIGGER activity_log_exclude_protected_system_admins
BEFORE INSERT ON "ActivityLog"
FOR EACH ROW
EXECUTE FUNCTION prevent_protected_system_admin_activity_log_insert();

COMMIT;
