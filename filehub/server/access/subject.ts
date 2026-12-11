// Kullanıcının etkin yetkilerini (Subject) veritabanından derler: birim bazlı rol atamaları, kullanıcıya özel
// istisnalar, aktif vekaletler, belge bazlı erişim kayıtları ve eski ortak alan üyeliği bitleri. Süresi dolmuş,
// iptal edilmiş veya henüz başlamamış kayıtlar dikkate alınmaz; vekalet süresi bitince yetki kendiliğinden düşer.
import type { AccessEffect, AccessScope, Prisma, SharedSpace, SpaceVisibility, UserRole } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { documentFlowGrant, flowGrants, workflowMember, type FlowMember, type ActiveGrant } from "./flow-access.js";
import { effectivePermissions } from "../services/access.js";
import { isPermissionKey, legacyClearance, legacyPermissionMap, type PermissionKey, type Scope } from "./catalog.js";
import type { Denial, Grant, Subject } from "./policy.js";

export type UnitMap = Map<string, { id: string; name: string; parentId: string | null }>;

let unitCache: { loadedAt: number; units: UnitMap } | null = null;
const unitCacheTtlMs = 5_000;

/** Birim hiyerarşisi küçük ve seyrek değişir; istek başına tek sorgu yerine kısa süreli önbellek kullanılır. */
export async function loadUnits(db: Prisma.TransactionClient = prisma): Promise<UnitMap> {
  if (db === prisma && unitCache && Date.now() - unitCache.loadedAt < unitCacheTtlMs) return unitCache.units;
  const rows = await db.organizationUnit.findMany({ select: { id: true, name: true, parentId: true } });
  const units: UnitMap = new Map(rows.map((row) => [row.id, row]));
  // Never publish an interactive transaction's uncommitted view to the shared cache.
  if (db === prisma) unitCache = { loadedAt: Date.now(), units };
  return units;
}

export function invalidateUnitCache(): void {
  unitCache = null;
}

/** Birimden köke doğru kimlik yolu (döngü koruması ile). */
export function unitPath(units: UnitMap, unitId: string | null): string[] {
  const path: string[] = [];
  let current = unitId;
  while (current && !path.includes(current) && path.length < 32) {
    path.push(current);
    current = units.get(current)?.parentId ?? null;
  }
  return path;
}

export function activeWindow(now: Date) {
  return { revokedAt: null, validFrom: { lte: now }, OR: [{ validUntil: null }, { validUntil: { gt: now } }] };
}

export function permissionList(value: unknown): PermissionKey[] {
  return Array.isArray(value) ? value.filter((entry): entry is PermissionKey => typeof entry === "string" && isPermissionKey(entry)) : [];
}

export type LegacySpaceAccess = { id: string; ownerId: string; visibility: SpaceVisibility; memberPermissions: number | null | undefined };

/** Eski ortak alan bitlerinden belge izinleri: sahip her şeyi yapar, üyeler bitlerine göre; gizlilik yetkisi bitlerden türer. */
export function legacyGrants(userId: string, spaces: Iterable<LegacySpaceAccess>): Grant[] {
  const grants: Grant[] = [];
  for (const space of spaces) {
    const { permissions, isOwner } = effectivePermissions(space, space.memberPermissions, userId);
    if (!permissions && !isOwner) continue;
    const clearance = legacyClearance(permissions, isOwner);
    const keys = new Set<PermissionKey>();
    for (const entry of legacyPermissionMap) {
      if (permissions & entry.bit) for (const key of entry.permissions) keys.add(key);
    }
    if (isOwner) {
      keys.add("document.manage_access");
      keys.add("document.view_confidential");
    } else if (permissions & (1 << 6)) {
      keys.add("document.view_confidential");
    }
    for (const permission of keys) {
      grants.push({ permission, scope: "SPACE", unitIds: null, spaceId: space.id, clearance, source: "legacy", roleKey: isOwner ? "OWNER" : "MEMBER", roleName: isOwner ? "Alan sahibi" : "Alan üyesi" });
    }
  }
  return grants;
}

export type SubjectOptions = {
  /** Eski alan izinleri için değerlendirilecek alanlar (belge detayında belgenin alanı, listede erişilebilen alanlar). */
  spaces?: Iterable<LegacySpaceAccess>;
  /** Belge bazlı erişim kayıtları bu belge için yüklenir. */
  documentId?: string;
  now?: Date;
};

export type SubjectRole = {
  roleId: string;
  roleKey: string;
  roleName: string;
  clearance: number;
  unitId: string | null;
  unitName: string | null;
  validUntil: Date | null;
  viaDelegation: { fromUserId: string; fromDisplayName: string; endsAt: Date } | null;
};

export type SubjectDetails = Subject & {
  flowMember?: FlowMember;
  flowGrant?: ActiveGrant;
  roles: SubjectRole[];
  /** Rol atamasıyla erişilen birimler; null girdisi kurum geneli atamayı gösterir. */
  unitIds: Array<string | null>;
  organizationWide: boolean;
  units: UnitMap;
};

/** Kullanıcının etkin yetkilerini derler. Sistem yöneticisi belge içeriğine örtük erişim kazanmaz (görev ayrılığı). */
export async function loadSubject(userId: string, options: SubjectOptions = {}, db: Prisma.TransactionClient = prisma): Promise<SubjectDetails> {
  const now = options.now ?? new Date();
  const [user, assignments, overrides, delegations, documentGrants, units] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { role: true } }),
    db.userRoleAssignment.findMany({
      where: { userId, ...activeWindow(now) },
      include: { role: { include: { permissions: true } }, unit: { select: { id: true, name: true } } },
    }),
    db.userPermissionOverride.findMany({ where: { userId, ...activeWindow(now) } }),
    db.accessDelegation.findMany({
      where: { toUserId: userId, revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now }, fromUser: { status: "ACTIVE" } },
      include: { role: { include: { permissions: true } }, unit: { select: { id: true, name: true } }, fromUser: { select: { id: true, displayName: true } } },
    }),
    options.documentId
      ? db.documentAccessGrant.findMany({ where: { documentId: options.documentId, userId, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] } })
      : Promise.resolve([]),
    loadUnits(db),
  ]);
  const subject=assembleSubject(userId, { role: user?.role ?? null, assignments, overrides, delegations, documentGrants, units }, options.spaces);
  subject.flowMember=await workflowMember(userId,db);
  if(options.documentId){subject.flowGrant=await documentFlowGrant(db,subject.flowMember,options.documentId);
    if(subject.flowGrant)subject.grants.push(...flowGrants(subject.flowGrant,options.documentId));}
  return subject;
}

type RoleRow = { key: string; name: string; clearance: number; permissions: Array<{ permission: string; scope: AccessScope }> };
export type AssignmentRow = { roleId: string; unitId: string | null; validUntil: Date | null; role: RoleRow; unit: { id: string; name: string } | null };
export type DelegationRow = { roleId: string; unitId: string | null; endsAt: Date; permissions: unknown; role: RoleRow; unit: { id: string; name: string } | null; fromUser: { id: string; displayName: string } };
export type OverrideRow = { permission: string; scope: AccessScope; effect: AccessEffect; unitId: string | null; reason: string };
export type DocumentGrantRow = { documentId: string; permissions: unknown; clearance: number };
/** Subject derlemesi için etkin (süresi geçerli, iptal edilmemiş) ham kayıtlar; tek kullanıcı ya da toplu yükleme için. */
export type SubjectRows = {
  role: UserRole | null;
  assignments: AssignmentRow[];
  overrides: OverrideRow[];
  delegations: DelegationRow[];
  documentGrants: DocumentGrantRow[];
  units: UnitMap;
};

/** Ham kayıtlardan Subject derler (saf fonksiyon); `loadSubject` ve toplu aday hesabı aynı kuralları buradan alır. */
export function assembleSubject(userId: string, rows: SubjectRows, spaces?: Iterable<LegacySpaceAccess>): SubjectDetails {
  const { assignments, overrides, delegations, documentGrants, units } = rows;
  const grants: Grant[] = [];
  const denials: Denial[] = [];
  const roles: SubjectRole[] = [];
  const unitIds = new Set<string | null>();

  for (const assignment of assignments) {
    unitIds.add(assignment.unitId);
    roles.push({ roleId: assignment.roleId, roleKey: assignment.role.key, roleName: assignment.role.name, clearance: assignment.role.clearance, unitId: assignment.unitId, unitName: assignment.unit?.name ?? null, validUntil: assignment.validUntil, viaDelegation: null });
    for (const entry of assignment.role.permissions) {
      if (!isPermissionKey(entry.permission)) continue;
      grants.push({ permission: entry.permission, scope: entry.scope, unitIds: assignment.unitId ? [assignment.unitId] : null, clearance: assignment.role.clearance, source: "role", roleKey: assignment.role.key, roleName: assignment.role.name });
    }
  }

  for (const delegation of delegations) {
    const allowed = permissionList(delegation.permissions);
    unitIds.add(delegation.unitId);
    roles.push({ roleId: delegation.roleId, roleKey: delegation.role.key, roleName: delegation.role.name, clearance: delegation.role.clearance, unitId: delegation.unitId, unitName: delegation.unit?.name ?? null, validUntil: delegation.endsAt, viaDelegation: { fromUserId: delegation.fromUser.id, fromDisplayName: delegation.fromUser.displayName, endsAt: delegation.endsAt } });
    for (const entry of delegation.role.permissions) {
      if (!isPermissionKey(entry.permission)) continue;
      if (allowed.length && !allowed.includes(entry.permission)) continue;
      grants.push({ permission: entry.permission, scope: entry.scope, unitIds: delegation.unitId ? [delegation.unitId] : null, clearance: delegation.role.clearance, source: "delegation", roleKey: delegation.role.key, roleName: delegation.role.name, onBehalfOf: { userId: delegation.fromUser.id, displayName: delegation.fromUser.displayName } });
    }
  }

  for (const override of overrides) {
    if (!isPermissionKey(override.permission)) continue;
    const scope = override.scope as Scope;
    if (override.effect === "DENY") {
      denials.push({ permission: override.permission, scope, unitIds: override.unitId ? [override.unitId] : null, reason: override.reason });
      continue;
    }
    unitIds.add(override.unitId);
    // İstisna gizlilik yetkisi taşımaz; görüntüleme istisnası en fazla "Kısıtlı" seviyeye kadar görünürlük verir.
    grants.push({ permission: override.permission, scope, unitIds: override.unitId ? [override.unitId] : null, clearance: 3, source: "override", roleName: "Özel yetki" });
  }

  for (const grant of documentGrants) {
    const keys = new Set(permissionList(grant.permissions));
    keys.add("document.view");
    if (grant.clearance >= 4) keys.add("document.view_confidential");
    for (const permission of keys) {
      grants.push({ permission, scope: "DOCUMENT", unitIds: null, documentId: grant.documentId, clearance: grant.clearance, source: "grant", roleName: "Belge erişimi" });
    }
  }

  if (spaces) grants.push(...legacyGrants(userId, spaces));

  return {
    userId,
    isSystemAdmin: rows.role === "SYSTEM_ADMIN",
    grants,
    denials,
    roles,
    unitIds: [...unitIds],
    organizationWide: unitIds.has(null),
    units,
  };
}

/** Belge detayı için alan + üyelik yükler ve eski bitleri Subject'e ekler. */
export async function subjectForSpace(userId: string, space: Pick<SharedSpace, "id" | "ownerId" | "visibility">, documentId?: string, db: Prisma.TransactionClient = prisma): Promise<SubjectDetails & { memberPermissions: number | null }> {
  const membership = await db.spaceMember.findUnique({ where: { spaceId_userId: { spaceId: space.id, userId } }, select: { permissions: true } });
  const subject = await loadSubject(userId, { spaces: [{ id: space.id, ownerId: space.ownerId, visibility: space.visibility, memberPermissions: membership?.permissions ?? null }], documentId }, db);
  return { ...subject, memberPermissions: membership?.permissions ?? null };
}

/** Yetkiyi sağlayan kaydın denetim izinde görünen rol adı. */
export function describeGrant(grant: Grant | null | undefined): string | null {
  if (!grant) return null;
  const base = grant.roleName ?? grant.roleKey ?? grant.source;
  return grant.onBehalfOf ? `${base} (vekaleten: ${grant.onBehalfOf.displayName})` : base;
}
