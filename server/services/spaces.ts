import type { SharedSpace, SpaceKind, SpaceVisibility } from "@prisma/client";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { permissionNames } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { ensureUnit } from "../access/units.js";
import { effectivePermissions } from "./access.js";
import { getEffectiveSystemSettings } from "./settings.js";

/** Nextcloud Team Folder mount noktası: okunabilir ad + kısa kimlik; yol ayraçları ve kontrol karakterleri temizlenir. */
export function mountPointFor(name: string, id: string): string {
  const normalized = Array.from(name.normalize("NFKC"))
    .map((character) => character === "/" || character === "\\" || character.charCodeAt(0) <= 31 ? " " : character)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return `${normalized.slice(0, 90)} — ${id.slice(0, 8)}`;
}

/** Listeleme yanıtları için etkin izin adları ve sahiplik bilgisi. */
export function serializeSpaceAccess(
  space: { ownerId: string; visibility: SpaceVisibility },
  memberPermissions: number | null,
  userId: string,
): { permissions: string[]; isOwner: boolean } {
  const access = effectivePermissions(space, memberPermissions, userId);
  return { permissions: permissionNames(access.permissions), isOwner: access.isOwner };
}

export type SpaceAllowance = { spaceCount: number; maxSpaces: number; remainingQuota: bigint };

/** Kullanıcının yeni alan açma hakkını (adet ve kalan kota) döndürür. */
export async function getSpaceAllowance(config: AppConfig, ownerId: string): Promise<SpaceAllowance> {
  const settings = await getEffectiveSystemSettings(config);
  const [owner, spaceCount, allocated] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: ownerId }, select: { quotaBytes: true } }),
    prisma.sharedSpace.count({ where: { ownerId, deletedAt: null } }),
    prisma.sharedSpace.aggregate({ where: { ownerId, deletedAt: null }, _sum: { quotaBytes: true } }),
  ]);
  return {
    spaceCount,
    maxSpaces: settings.maxSharedSpacesPerUser,
    remainingQuota: owner.quotaBytes - (allocated._sum.quotaBytes ?? 0n),
  };
}

export function assertSpaceAllowance(allowance: SpaceAllowance, quotaBytes: bigint, options: { ignoreSpaceCount?: boolean } = {}): void {
  if (!options.ignoreSpaceCount && allowance.spaceCount >= allowance.maxSpaces) {
    throw new AppError(422, "SPACE_LIMIT_REACHED", "Ortak alan oluşturma limitine ulaştınız.");
  }
  if (quotaBytes > allowance.remainingQuota) {
    throw new AppError(422, "QUOTA_EXCEEDED", `Bu alan için en fazla ${allowance.remainingQuota > 0n ? allowance.remainingQuota.toString() : "0"} bayt kota ayırabilirsiniz. Kullanıcı kotanızın kalan kısmını kontrol edin.`, { fields: { quotaBytes: ["Kullanıcı kotanızın kalan kısmından daha yüksek bir alan kotası girdiniz."] } });
  }
}

type ProvisionSpaceInput = {
  ownerId: string;
  name: string;
  description?: string | null;
  visibility: SpaceVisibility;
  kind?: SpaceKind;
  department?: string | null;
  quotaBytes: bigint;
};

export type ProvisionResult =
  | { ok: true; space: SharedSpace }
  | { ok: false; space: SharedSpace; errorCode: string; error: unknown };

/** Nextcloud Team Folder'ı oluşturur/uzlaştırır ve satırı ACTIVE yapar; hata durumunda FAILED bırakır. */
async function attachGroupFolder(nextcloud: NextcloudClient, space: SharedSpace): Promise<ProvisionResult> {
  try {
    const folder = await nextcloud.ensureGroupFolder(mountPointFor(space.name, space.id), space.quotaBytes);
    const active = await prisma.sharedSpace.update({
      where: { id: space.id },
      data: { provisioningStatus: "ACTIVE", nextcloudFolderId: folder.id, nextcloudMountPoint: folder.mountPoint, provisioningError: null },
    });
    return { ok: true, space: active };
  } catch (error) {
    const errorCode = error instanceof AppError ? error.code : "PROVISIONING_FAILED";
    const failed = await prisma.sharedSpace.update({
      where: { id: space.id },
      data: { provisioningStatus: "FAILED", provisioningError: errorCode },
    });
    return { ok: false, space: failed, errorCode, error };
  }
}

/**
 * Telafi edilebilir sıra: portal satırı PROVISIONING → Nextcloud Team Folder → ACTIVE. Nextcloud adımı
 * başarısız olursa satır FAILED kalır ve daha sonra yeniden uzlaştırılabilir; hata çağırana bildirilir.
 */
export async function provisionSpace(nextcloud: NextcloudClient, input: ProvisionSpaceInput): Promise<ProvisionResult> {
  const space = await prisma.sharedSpace.create({
    data: {
      ownerId: input.ownerId,
      name: input.name,
      description: input.description ?? undefined,
      visibility: input.visibility,
      kind: input.kind ?? "SHARED",
      department: input.department ?? undefined,
      // Departman alanı organizasyon birimine bağlanır; rol atamaları ve iş akışları bu birim üzerinden çalışır.
      unitId: input.department ? (await ensureUnit(input.department)).id : undefined,
      quotaBytes: input.quotaBytes,
    },
  });
  return attachGroupFolder(nextcloud, space);
}

/** FAILED/PROVISIONING durumundaki alanı Nextcloud ile idempotent biçimde yeniden uzlaştırır. */
export async function reconcileSpace(nextcloud: NextcloudClient, space: SharedSpace): Promise<ProvisionResult> {
  const pending = await prisma.sharedSpace.update({ where: { id: space.id }, data: { provisioningStatus: "PROVISIONING", provisioningError: null } });
  return attachGroupFolder(nextcloud, pending);
}
