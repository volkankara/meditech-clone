ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_protected_system_admin_check";

ALTER TABLE "User" ADD CONSTRAINT "User_protected_system_admin_check" CHECK (
  ("role" <> 'SYSTEM_ADMIN' OR "username" = 'fyodor.dostoyevski')
  AND (
    "username" <> 'fyodor.dostoyevski'
    OR ("role" = 'SYSTEM_ADMIN' AND "status" = 'ACTIVE' AND "deletedAt" IS NULL)
  )
);

CREATE OR REPLACE FUNCTION prevent_protected_system_admin_mutation()
RETURNS trigger AS $$
BEGIN
  IF OLD."username" = 'fyodor.dostoyevski' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Protected system administrator cannot be deleted';
    END IF;
    IF NEW."username" <> OLD."username"
      OR NEW."role" <> 'SYSTEM_ADMIN'
      OR NEW."status" <> 'ACTIVE'
      OR NEW."deletedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Protected system administrator identity cannot be changed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "User_protected_system_admin_mutation" ON "User";
CREATE TRIGGER "User_protected_system_admin_mutation"
BEFORE UPDATE OR DELETE ON "User"
FOR EACH ROW EXECUTE FUNCTION prevent_protected_system_admin_mutation();
