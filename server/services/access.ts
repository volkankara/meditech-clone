import { AppError, forbidden, notFound } from "../lib/errors.js";
import { hasPermission, Permission, RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";

export async function getSpaceAccess(spaceId: string, userId: string) {
  const space = await prisma.sharedSpace.findFirst({
    where: { id: spaceId, deletedAt: null, provisioningStatus: "ACTIVE" },
    include: {
      members: { where: { userId }, take: 1 },
      owner: { select: { id: true, username: true, displayName: true } },
      _count: { select: { members: true } },
    },
  });
  if (!space) throw notFound("Ortak alan bulunamadı.");

  if (space.ownerId === userId) {
    return { space, permissions: RolePermissions.OWNER, isOwner: true };
  }

  if (space.closedAt) throw notFound("Ortak alan bulunamadı.");

  const membership = space.members[0];
  const publicPermissions = space.visibility === "COMPANY_PUBLIC"
    ? Permission.VIEW | Permission.DOWNLOAD
    : 0;
  const permissions = (membership?.permissions ?? 0) | publicPermissions;
  if (!hasPermission(permissions, Permission.VIEW)) throw notFound("Ortak alan bulunamadı.");
  return { space, permissions, isOwner: false };
}

export async function requireSpacePermission(spaceId: string, userId: string, required: number) {
  const access = await getSpaceAccess(spaceId, userId);
  if (access.space.closedAt) throw new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır. Dosya ve paylaşım işlemleri yeniden açılana kadar kullanılamaz.");
  if (!hasPermission(access.permissions, required)) throw forbidden();
  return access;
}

export async function requireSpaceOwner(spaceId: string, userId: string, options: { allowClosed?: boolean; allowNonActive?: boolean } = {}) {
  const space = await prisma.sharedSpace.findFirst({
    where: { id: spaceId, deletedAt: null, ...(!options.allowNonActive ? { provisioningStatus: "ACTIVE" as const } : {}) },
  });
  if (!space) throw notFound("Ortak alan bulunamadı.");
  if (space.ownerId !== userId) {
    throw forbidden("Ortak alan üyelerini ve ayarlarını yalnızca alan sahibi yönetebilir.");
  }
  if (space.closedAt && !options.allowClosed) {
    throw new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır. Önce alanı yeniden açın.");
  }
  return space;
}
