BEGIN;

LOCK TABLE "ActivityLog" IN ACCESS EXCLUSIVE MODE;

DROP TRIGGER activity_log_append_only ON "ActivityLog";

DELETE FROM "ActivityLog"
WHERE "userId" = (
  SELECT "id"
  FROM "User"
  WHERE "username" = 'fyodor.dostoyevski'
);

CREATE TRIGGER activity_log_append_only
BEFORE UPDATE OR DELETE ON "ActivityLog"
FOR EACH ROW
EXECUTE FUNCTION prevent_activity_log_mutation();

CREATE OR REPLACE FUNCTION prevent_fyodor_activity_log_insert()
RETURNS trigger AS $$
BEGIN
  IF NEW."userId" IS NOT NULL AND EXISTS (
    SELECT 1
    FROM "User"
    WHERE "id" = NEW."userId"
      AND "username" = 'fyodor.dostoyevski'
  ) THEN
    RAISE EXCEPTION 'Protected system administrator activity must not be logged';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER activity_log_exclude_fyodor
BEFORE INSERT ON "ActivityLog"
FOR EACH ROW
EXECUTE FUNCTION prevent_fyodor_activity_log_insert();

COMMIT;
