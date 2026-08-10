CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'DISABLED');
CREATE TYPE "SpaceVisibility" AS ENUM ('PRIVATE', 'COMPANY_PUBLIC');
CREATE TYPE "ProvisioningStatus" AS ENUM ('PROVISIONING', 'ACTIVE', 'FAILED', 'DELETING');
CREATE TYPE "SpaceRole" AS ENUM ('VIEWER', 'CONTRIBUTOR', 'EDITOR', 'MANAGER', 'CUSTOM');
CREATE TYPE "UploadStatus" AS ENUM ('PENDING', 'UPLOADING', 'PAUSED', 'COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED');
CREATE TYPE "PublicShareStatus" AS ENUM ('ACTIVE', 'REVOKED', 'EXPIRED');
CREATE TYPE "ArchiveStatus" AS ENUM ('QUEUED', 'PROCESSING', 'READY', 'FAILED', 'EXPIRED', 'CANCELLED');

CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "username" VARCHAR(64) NOT NULL,
    "email" VARCHAR(254),
    "displayName" VARCHAR(120) NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'USER',
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "quotaBytes" BIGINT NOT NULL DEFAULT 53687091200,
    "nextcloudUserId" VARCHAR(64),
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "passwordChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "csrfTokenHash" CHAR(64) NOT NULL,
    "ipAddress" VARCHAR(64),
    "userAgent" VARCHAR(512),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SharedSpace" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "visibility" "SpaceVisibility" NOT NULL DEFAULT 'PRIVATE',
    "provisioningStatus" "ProvisioningStatus" NOT NULL DEFAULT 'PROVISIONING',
    "ownerId" UUID NOT NULL,
    "quotaBytes" BIGINT NOT NULL,
    "usedBytes" BIGINT NOT NULL DEFAULT 0,
    "nextcloudFolderId" INTEGER,
    "nextcloudMountPoint" VARCHAR(255),
    "nextcloudGroupId" VARCHAR(64),
    "provisioningError" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),
    CONSTRAINT "SharedSpace_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SpaceMember" (
    "id" UUID NOT NULL,
    "spaceId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "role" "SpaceRole" NOT NULL DEFAULT 'VIEWER',
    "permissions" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SpaceMember_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UploadSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "spaceId" UUID NOT NULL,
    "targetPath" VARCHAR(2048) NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "lastModified" BIGINT NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "nextcloudUploadId" VARCHAR(100) NOT NULL,
    "uploadedBytes" BIGINT NOT NULL DEFAULT 0,
    "chunkSize" INTEGER NOT NULL DEFAULT 10485760,
    "nextChunk" INTEGER NOT NULL DEFAULT 1,
    "status" "UploadStatus" NOT NULL DEFAULT 'PENDING',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "checksumSha256" CHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "UploadSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PublicShare" (
    "id" UUID NOT NULL,
    "spaceId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "path" VARCHAR(2048) NOT NULL,
    "nextcloudShareId" INTEGER NOT NULL,
    "tokenHint" VARCHAR(16),
    "allowDownload" BOOLEAN NOT NULL DEFAULT true,
    "allowUpload" BOOLEAN NOT NULL DEFAULT false,
    "passwordRequired" BOOLEAN NOT NULL DEFAULT false,
    "status" "PublicShareStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "PublicShare_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ArchiveJob" (
    "id" UUID NOT NULL,
    "spaceId" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "provider" VARCHAR(40) NOT NULL DEFAULT 'download',
    "status" "ArchiveStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "resultRef" VARCHAR(2048),
    "sizeBytes" BIGINT,
    "errorCode" VARCHAR(80),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    CONSTRAINT "ArchiveJob_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ActivityLog" (
    "id" UUID NOT NULL,
    "userId" UUID,
    "spaceId" UUID,
    "action" VARCHAR(80) NOT NULL,
    "objectType" VARCHAR(80) NOT NULL,
    "objectId" VARCHAR(255),
    "objectName" VARCHAR(500),
    "ipAddress" VARCHAR(64),
    "requestId" VARCHAR(100),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SystemSetting" (
    "key" VARCHAR(120) NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" UUID,
    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "User_nextcloudUserId_key" ON "User"("nextcloudUserId");
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_userId_expiresAt_idx" ON "Session"("userId", "expiresAt");
CREATE INDEX "Session_expiresAt_revokedAt_idx" ON "Session"("expiresAt", "revokedAt");
CREATE UNIQUE INDEX "SharedSpace_nextcloudFolderId_key" ON "SharedSpace"("nextcloudFolderId");
CREATE UNIQUE INDEX "SharedSpace_nextcloudGroupId_key" ON "SharedSpace"("nextcloudGroupId");
CREATE INDEX "SharedSpace_ownerId_deletedAt_idx" ON "SharedSpace"("ownerId", "deletedAt");
CREATE INDEX "SharedSpace_visibility_provisioningStatus_deletedAt_idx" ON "SharedSpace"("visibility", "provisioningStatus", "deletedAt");
CREATE INDEX "SpaceMember_userId_spaceId_idx" ON "SpaceMember"("userId", "spaceId");
CREATE UNIQUE INDEX "SpaceMember_spaceId_userId_key" ON "SpaceMember"("spaceId", "userId");
CREATE UNIQUE INDEX "UploadSession_nextcloudUploadId_key" ON "UploadSession"("nextcloudUploadId");
CREATE INDEX "UploadSession_userId_spaceId_targetPath_fingerprint_status_idx" ON "UploadSession"("userId", "spaceId", "targetPath", "fingerprint", "status");
CREATE INDEX "UploadSession_spaceId_status_expiresAt_idx" ON "UploadSession"("spaceId", "status", "expiresAt");
CREATE INDEX "UploadSession_userId_status_expiresAt_idx" ON "UploadSession"("userId", "status", "expiresAt");
CREATE UNIQUE INDEX "PublicShare_nextcloudShareId_key" ON "PublicShare"("nextcloudShareId");
CREATE INDEX "PublicShare_spaceId_status_idx" ON "PublicShare"("spaceId", "status");
CREATE INDEX "ArchiveJob_status_createdAt_idx" ON "ArchiveJob"("status", "createdAt");
CREATE INDEX "ArchiveJob_spaceId_createdAt_idx" ON "ArchiveJob"("spaceId", "createdAt");
CREATE INDEX "ActivityLog_userId_createdAt_idx" ON "ActivityLog"("userId", "createdAt");
CREATE INDEX "ActivityLog_spaceId_createdAt_idx" ON "ActivityLog"("spaceId", "createdAt");
CREATE INDEX "ActivityLog_action_createdAt_idx" ON "ActivityLog"("action", "createdAt");

ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SharedSpace" ADD CONSTRAINT "SharedSpace_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SpaceMember" ADD CONSTRAINT "SpaceMember_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SpaceMember" ADD CONSTRAINT "SpaceMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UploadSession" ADD CONSTRAINT "UploadSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UploadSession" ADD CONSTRAINT "UploadSession_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PublicShare" ADD CONSTRAINT "PublicShare_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PublicShare" ADD CONSTRAINT "PublicShare_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ArchiveJob" ADD CONSTRAINT "ArchiveJob_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ArchiveJob" ADD CONSTRAINT "ArchiveJob_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "SharedSpace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

