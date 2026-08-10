import type { UserRole } from "@prisma/client";
import { forbidden, notFound } from "../lib/errors.js";
import { hasPermission, Permission, RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";

export async function getSpaceAccess(spaceId: string, userId: string, userRole: UserRole) {
  const space = await prisma.sharedSpace.findFirst({
    where: { id: spaceId, deletedAt: null, provisioningStatus: "ACTIVE" },
    include: { members: { where: { userId }, take: 1 } },
  });
  if (!space) throw notFound("Ortak alan bulunamadı.");

  if (userRole === "ADMIN" || space.ownerId === userId) {
    return { space, permissions: RolePermissions.MANAGER };
  }

  const membership = space.members[0];
  const publicPermissions = space.visibility === "COMPANY_PUBLIC"
    ? Permission.VIEW | Permission.DOWNLOAD
    : 0;
  const permissions = (membership?.permissions ?? 0) | publicPermissions;
  if (!hasPermission(permissions, Permission.VIEW)) throw notFound("Ortak alan bulunamadı.");
  return { space, permissions };
}

export async function requireSpacePermission(spaceId: string, userId: string, userRole: UserRole, required: number) {
  const access = await getSpaceAccess(spaceId, userId, userRole);
  if (!hasPermission(access.permissions, required)) throw forbidden();
  return access;
}

