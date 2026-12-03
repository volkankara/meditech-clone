-- Belge yetkilendirme sistemi (RBAC/ABAC): yeni belge durumları ve gizlilik seviyeleri, organizasyon birimleri,
-- izin grubu olarak roller, birim bazlı rol atamaları, kullanıcıya özel istisnalar, vekalet, belge bazlı erişim,
-- dinamik iş akışları, belge görüşleri ve genişletilmiş denetim izi alanları. Mevcut veriler korunur; varsayılan
-- roller, iş akışları ve birim eşlemeleri bir sonraki migration'da (defaults) yüklenir çünkü yeni enum değerleri
-- eklendikleri transaction içinde kullanılamaz.

-- AlterEnum: belge durumları (şema sırasına göre konumlandırılır)
ALTER TYPE "DocumentStatus" ADD VALUE 'CONTROL_PENDING' AFTER 'REVIEW';
ALTER TYPE "DocumentStatus" ADD VALUE 'APPROVAL_PENDING' AFTER 'CONTROL_PENDING';
ALTER TYPE "DocumentStatus" ADD VALUE 'RETURNED' AFTER 'REJECTED';
ALTER TYPE "DocumentStatus" ADD VALUE 'IN_REVISION' AFTER 'RETURNED';
ALTER TYPE "DocumentStatus" ADD VALUE 'CANCELLED' AFTER 'IN_REVISION';

-- AlterEnum: gizlilik seviyeleri (Genel, Birim içi, Kısıtlı, Gizli, Çok gizli)
ALTER TYPE "DocumentConfidentiality" ADD VALUE 'PUBLIC' BEFORE 'INTERNAL';
ALTER TYPE "DocumentConfidentiality" ADD VALUE 'RESTRICTED' AFTER 'INTERNAL';
ALTER TYPE "DocumentConfidentiality" ADD VALUE 'TOP_SECRET' AFTER 'CONFIDENTIAL';

-- AlterEnum: iş akışı kararları
ALTER TYPE "DocumentDecisionAction" ADD VALUE 'FORWARD' AFTER 'SUBMIT';
ALTER TYPE "DocumentDecisionAction" ADD VALUE 'ASSIGN' AFTER 'FORWARD';
ALTER TYPE "DocumentDecisionAction" ADD VALUE 'CONTROL' AFTER 'ASSIGN';
ALTER TYPE "DocumentDecisionAction" ADD VALUE 'RETURN' AFTER 'REJECT';
ALTER TYPE "DocumentDecisionAction" ADD VALUE 'REVISE' AFTER 'RETURN';
ALTER TYPE "DocumentDecisionAction" ADD VALUE 'CANCEL' AFTER 'REVISE';

-- CreateEnum
CREATE TYPE "AccessScope" AS ENUM ('OWN', 'ASSIGNED', 'TEAM', 'UNIT', 'UNITS', 'ORGANIZATION');

-- CreateEnum
CREATE TYPE "AccessEffect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "DocumentCommentKind" AS ENUM ('NOTE', 'OPINION', 'RETURN', 'DECISION');

-- AlterTable
ALTER TABLE "SharedSpace" ADD COLUMN     "unitId" UUID;

-- AlterTable
ALTER TABLE "ActivityLog" ADD COLUMN     "actorRole" VARCHAR(80),
ADD COLUMN     "documentVersion" INTEGER,
ADD COLUMN     "previousStatus" VARCHAR(40),
ADD COLUMN     "nextStatus" VARCHAR(40),
ADD COLUMN     "reason" VARCHAR(1000),
ADD COLUMN     "onBehalfOfUserId" UUID;

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "assigneeId" UUID,
ADD COLUMN     "workflowId" UUID,
ADD COLUMN     "workflowStep" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cancelledAt" TIMESTAMP(3),
ADD COLUMN     "cancelReason" VARCHAR(1000) NOT NULL DEFAULT '',
ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "DocumentDecision" ADD COLUMN     "targetUserId" UUID,
ADD COLUMN     "onBehalfOfUserId" UUID,
ADD COLUMN     "fromStatus" "DocumentStatus",
ADD COLUMN     "toStatus" "DocumentStatus";

-- CreateTable
CREATE TABLE "OrganizationUnit" (
    "id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "code" VARCHAR(40),
    "parentId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationUnit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRole" (
    "id" UUID NOT NULL,
    "key" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "clearance" INTEGER NOT NULL DEFAULT 2,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccessRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessRolePermission" (
    "id" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "permission" VARCHAR(80) NOT NULL,
    "scope" "AccessScope" NOT NULL DEFAULT 'UNIT',

    CONSTRAINT "AccessRolePermission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserRoleAssignment" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "unitId" UUID,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "reason" VARCHAR(500) NOT NULL DEFAULT '',
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "UserRoleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserPermissionOverride" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "permission" VARCHAR(80) NOT NULL,
    "scope" "AccessScope" NOT NULL DEFAULT 'UNIT',
    "effect" "AccessEffect" NOT NULL DEFAULT 'ALLOW',
    "unitId" UUID,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validUntil" TIMESTAMP(3),
    "reason" VARCHAR(500) NOT NULL DEFAULT '',
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "UserPermissionOverride_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessDelegation" (
    "id" UUID NOT NULL,
    "fromUserId" UUID NOT NULL,
    "toUserId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "permissions" JSONB NOT NULL,
    "unitId" UUID,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "AccessDelegation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentAccessGrant" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "permissions" JSONB NOT NULL,
    "clearance" INTEGER NOT NULL DEFAULT 5,
    "reason" VARCHAR(500) NOT NULL DEFAULT '',
    "grantedById" UUID,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "DocumentAccessGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowDefinition" (
    "id" UUID NOT NULL,
    "key" VARCHAR(60) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "documentType" VARCHAR(80),
    "unitId" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkflowDefinition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowStep" (
    "id" UUID NOT NULL,
    "workflowId" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" "DocumentStatus" NOT NULL,
    "permission" VARCHAR(80) NOT NULL,
    "roleId" UUID,

    CONSTRAINT "WorkflowStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentComment" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "versionId" UUID,
    "authorId" UUID NOT NULL,
    "kind" "DocumentCommentKind" NOT NULL DEFAULT 'NOTE',
    "body" VARCHAR(4000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentComment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationUnit_name_key" ON "OrganizationUnit"("name");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationUnit_code_key" ON "OrganizationUnit"("code");

-- CreateIndex
CREATE UNIQUE INDEX "AccessRole_key_key" ON "AccessRole"("key");

-- CreateIndex
CREATE UNIQUE INDEX "AccessRolePermission_roleId_permission_key" ON "AccessRolePermission"("roleId", "permission");

-- CreateIndex
CREATE INDEX "UserRoleAssignment_userId_revokedAt_validUntil_idx" ON "UserRoleAssignment"("userId", "revokedAt", "validUntil");

-- CreateIndex
CREATE INDEX "UserRoleAssignment_unitId_roleId_idx" ON "UserRoleAssignment"("unitId", "roleId");

-- CreateIndex
CREATE INDEX "UserPermissionOverride_userId_revokedAt_validUntil_idx" ON "UserPermissionOverride"("userId", "revokedAt", "validUntil");

-- CreateIndex
CREATE INDEX "AccessDelegation_toUserId_startsAt_endsAt_revokedAt_idx" ON "AccessDelegation"("toUserId", "startsAt", "endsAt", "revokedAt");

-- CreateIndex
CREATE INDEX "AccessDelegation_fromUserId_endsAt_idx" ON "AccessDelegation"("fromUserId", "endsAt");

-- CreateIndex
CREATE INDEX "DocumentAccessGrant_documentId_userId_revokedAt_idx" ON "DocumentAccessGrant"("documentId", "userId", "revokedAt");

-- CreateIndex
CREATE INDEX "DocumentAccessGrant_userId_revokedAt_idx" ON "DocumentAccessGrant"("userId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowDefinition_key_key" ON "WorkflowDefinition"("key");

-- CreateIndex
CREATE INDEX "WorkflowDefinition_documentType_unitId_active_idx" ON "WorkflowDefinition"("documentType", "unitId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "WorkflowStep_workflowId_order_key" ON "WorkflowStep"("workflowId", "order");

-- CreateIndex
CREATE INDEX "DocumentComment_documentId_createdAt_idx" ON "DocumentComment"("documentId", "createdAt");

-- CreateIndex
CREATE INDEX "SharedSpace_unitId_kind_idx" ON "SharedSpace"("unitId", "kind");

-- CreateIndex
CREATE INDEX "Document_assigneeId_status_idx" ON "Document"("assigneeId", "status");

-- CreateIndex
CREATE INDEX "Document_createdById_deletedAt_idx" ON "Document"("createdById", "deletedAt");

-- AddForeignKey
ALTER TABLE "SharedSpace" ADD CONSTRAINT "SharedSpace_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "WorkflowDefinition"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationUnit" ADD CONSTRAINT "OrganizationUnit_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "OrganizationUnit"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessRolePermission" ADD CONSTRAINT "AccessRolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "AccessRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRoleAssignment" ADD CONSTRAINT "UserRoleAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRoleAssignment" ADD CONSTRAINT "UserRoleAssignment_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "AccessRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRoleAssignment" ADD CONSTRAINT "UserRoleAssignment_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "OrganizationUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRoleAssignment" ADD CONSTRAINT "UserRoleAssignment_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "OrganizationUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPermissionOverride" ADD CONSTRAINT "UserPermissionOverride_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessDelegation" ADD CONSTRAINT "AccessDelegation_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessDelegation" ADD CONSTRAINT "AccessDelegation_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessDelegation" ADD CONSTRAINT "AccessDelegation_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "AccessRole"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessDelegation" ADD CONSTRAINT "AccessDelegation_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "OrganizationUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessDelegation" ADD CONSTRAINT "AccessDelegation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentAccessGrant" ADD CONSTRAINT "DocumentAccessGrant_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentAccessGrant" ADD CONSTRAINT "DocumentAccessGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentAccessGrant" ADD CONSTRAINT "DocumentAccessGrant_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowDefinition" ADD CONSTRAINT "WorkflowDefinition_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "OrganizationUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowStep" ADD CONSTRAINT "WorkflowStep_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "WorkflowDefinition"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowStep" ADD CONSTRAINT "WorkflowStep_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "AccessRole"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentComment" ADD CONSTRAINT "DocumentComment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentComment" ADD CONSTRAINT "DocumentComment_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "DocumentVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentComment" ADD CONSTRAINT "DocumentComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
