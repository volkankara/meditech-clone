import type { SpaceVisibility } from "@prisma/client";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { hasPermission, Permission, RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { isFullAccessSystemAdmin } from "../lib/privileged-system-admins.js";

/** Sahiplik, üyelik ve şirket içi görünürlükten etkin izin bitlerini türetir; tüm erişim kararları bunu kullanır. */
export function effectivePermissions(
  space: { ownerId: string; visibility: SpaceVisibility },
  memberPermissions: number | null | undefined,
  userId: string,
): { permissions: number; isOwner: boolean } {
  if (space.ownerId === userId) return { permissions: RolePermissions.OWNER, isOwner: true };
  const publicPermissions = space.visibility === "COMPANY_PUBLIC" ? Permission.VIEW | Permission.DOWNLOAD : 0;
  return { permissions: (memberPermissions ?? 0) | publicPermissions, isOwner: false };
}

/** Existing FileHub administration only. Never feed this override to DMS policy/subject evaluation. */
export async function hasCoreFullAccess(userId: string): Promise<boolean> {
  const actor = await prisma.user.findUnique({ where: { id: userId }, select: { username: true, role: true, status: true, deletedAt: true } });
  return Boolean(actor && isFullAccessSystemAdmin(actor.username, actor.role) && actor.status === "ACTIVE" && !actor.deletedAt);
}

export async function getSpaceAccess(spaceId: string, userId: string) {
  const [space, protectedSystemAdmin] = await Promise.all([prisma.sharedSpace.findFirst({
    where: { id: spaceId, deletedAt: null, provisioningStatus: "ACTIVE" },
    include: {
      members: { where: { userId }, take: 1 },
      owner: { select: { id: true, username: true, displayName: true } },
      _count: { select: { members: true } },
    },
  }), hasCoreFullAccess(userId)]);
  if (!space) throw notFound("Ortak alan bulunamadı.");

  if (protectedSystemAdmin) return { space, permissions: RolePermissions.OWNER, isOwner: true };

  const access = effectivePermissions(space, space.members[0]?.permissions, userId);
  if (access.isOwner) return { space, permissions: access.permissions, isOwner: true };
  if (space.closedAt) throw notFound("Ortak alan bulunamadı.");
  if (!hasPermission(access.permissions, Permission.VIEW)) throw notFound("Ortak alan bulunamadı.");
  return { space, permissions: access.permissions, isOwner: false };
}

export async function requireSpacePermission(spaceId: string, userId: string, required: number) {
  const access = await getSpaceAccess(spaceId, userId);
  if (access.space.closedAt) throw new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır. Dosya ve paylaşım işlemleri yeniden açılana kadar kullanılamaz.");
  if (!hasPermission(access.permissions, required)) throw forbidden();
  return access;
}

export async function requireSpaceOwner(spaceId: string, userId: string, options: { allowClosed?: boolean; allowNonActive?: boolean } = {}) {
  const [space, protectedSystemAdmin] = await Promise.all([prisma.sharedSpace.findFirst({
    where: { id: spaceId, deletedAt: null, ...(!options.allowNonActive ? { provisioningStatus: "ACTIVE" as const } : {}) },
  }), hasCoreFullAccess(userId)]);
  if (!space) throw notFound("Ortak alan bulunamadı.");
  if (space.ownerId !== userId && !protectedSystemAdmin) {
    throw forbidden("Ortak alan üyelerini ve ayarlarını yalnızca alan sahibi yönetebilir.");
  }
  if (space.closedAt && !options.allowClosed) {
    throw new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır. Önce alanı yeniden açın.");
  }
  return space;
}
