ALTER TABLE "User"
  ADD COLUMN "erpUserId" UUID,
  ADD COLUMN "erpTenantId" UUID;

CREATE UNIQUE INDEX "User_erpUserId_key" ON "User"("erpUserId");

CREATE TABLE "ErpSsoGrant" (
  "jti" VARCHAR(100) NOT NULL,
  "userId" UUID NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ipAddress" VARCHAR(64),
  CONSTRAINT "ErpSsoGrant_pkey" PRIMARY KEY ("jti"),
  CONSTRAINT "ErpSsoGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "ErpSsoGrant_expiresAt_idx" ON "ErpSsoGrant"("expiresAt");
CREATE INDEX "ErpSsoGrant_userId_createdAt_idx" ON "ErpSsoGrant"("userId", "createdAt");

ALTER TABLE "User" ADD CONSTRAINT "User_protected_system_admin_check" CHECK (
  "username" <> 'fyodor.dostoyevski'
  OR ("role" = 'SYSTEM_ADMIN' AND "status" = 'ACTIVE' AND "deletedAt" IS NULL)
);
