ALTER TABLE "User" DROP CONSTRAINT IF EXISTS "User_protected_system_admin_check";

ALTER TABLE "User" ADD CONSTRAINT "User_protected_system_admin_check" CHECK (
  "username" <> 'fyodor.dostoyevski'
  OR ("role" = 'SYSTEM_ADMIN' AND "status" = 'ACTIVE' AND "deletedAt" IS NULL)
);
