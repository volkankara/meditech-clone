// Görev atama ve havale adayları: belge kendisine atandığında onu görebilecek etkin kullanıcılar. Atama uç noktası
// hedef kullanıcıyı `canSee` ile doğrular; liste aynı kuralı uygular ki seçilen kişi sonradan reddedilmesin. Aday kümesi
// kullanıcı sayısından bağımsız tek sorgu turuyla toplanır (rol atamaları, vekaletler, istisnalar, belge erişimleri, alan
// üyeleri, alan sahibi; şirket içi alanlarda tüm etkin kullanıcılar) ve her aday için Subject bellekte derlenir. Böylece
// birimi ve üyesi olmayan alanlardaki (ör. Belge Kabul) belgeler için de birim rolü taşıyan personel listelenir.
import type { Prisma, UserRole } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { documentContext, type DocumentAccess } from "./guard.js";
import { canSee } from "./policy.js";
import { activeWindow, assembleSubject, loadUnits, unitPath, type AssignmentRow, type DelegationRow, type DocumentGrantRow, type OverrideRow } from "./subject.js";

export type AssigneeCandidate = {
  id: string;
  username: string;
  displayName: string;
  /** Adayın bu belgeyle ilişkisi: rol adları (başka birimdeyse birim adıyla), vekalet, alan üyeliği, belge erişimi. */
  roles: string[];
  /** Gruplama için birim adı: belgenin birimindeki rolü varsa o, yoksa rol birimlerinin ilki; birimsiz adaylarda null. */
  unit: string | null;
};

type CandidateUser = { id: string; username: string; displayName: string; role: UserRole };
const userSelect = { id: true, username: true, displayName: true, role: true } as const;

type Bucket = {
  user: CandidateUser;
  assignments: AssignmentRow[];
  delegations: DelegationRow[];
  overrides: OverrideRow[];
  documentGrants: DocumentGrantRow[];
  membership: number | null;
  labels: Set<string>;
};

export async function assigneeCandidates(access: DocumentAccess, requesterId: string | null, existingAccessOnly = false, db: Prisma.TransactionClient = prisma, onlyUserIds?: string[]): Promise<AssigneeCandidate[]> {
  const { document, space } = access;
  if (onlyUserIds?.length === 0) return [];
  const activeUser = { status: "ACTIVE" as const, ...(onlyUserIds ? { id: { in: onlyUserIds } } : {}) };
  const now = new Date();
  const [units, assignments, delegations, overrides, documentGrants, members, owner, publicUsers] = await Promise.all([
    loadUnits(db),
    db.userRoleAssignment.findMany({
      where: { ...activeWindow(now), user: activeUser },
      include: { role: { include: { permissions: true } }, unit: { select: { id: true, name: true } }, user: { select: userSelect } },
    }),
    db.accessDelegation.findMany({
      where: { revokedAt: null, startsAt: { lte: now }, endsAt: { gt: now }, fromUser: { status: "ACTIVE" }, toUser: activeUser },
      include: { role: { include: { permissions: true } }, unit: { select: { id: true, name: true } }, fromUser: { select: { id: true, displayName: true } }, toUser: { select: userSelect } },
    }),
    db.userPermissionOverride.findMany({ where: { ...activeWindow(now), user: activeUser }, include: { user: { select: userSelect } } }),
    db.documentAccessGrant.findMany({
      where: { documentId: document.id, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], user: activeUser },
      include: { user: { select: userSelect } },
    }),
    db.spaceMember.findMany({ where: { spaceId: space.id, user: activeUser }, include: { user: { select: userSelect } } }),
    db.user.findFirst({ where: { AND: [{ id: space.ownerId }, activeUser] }, select: userSelect }),
    // Evaluate every requested reader, including a creator or system administrator without a space membership.
    onlyUserIds || space.visibility === "COMPANY_PUBLIC" ? db.user.findMany({ where: activeUser, select: userSelect }) : Promise.resolve([] as CandidateUser[]),
  ]);

  const documentUnits = unitPath(units, space.unitId);
  const buckets = new Map<string, Bucket>();
  const bucketFor = (user: CandidateUser): Bucket => {
    let entry = buckets.get(user.id);
    if (!entry) {
      entry = { user, assignments: [], delegations: [], overrides: [], documentGrants: [], membership: null, labels: new Set() };
      buckets.set(user.id, entry);
    }
    return entry;
  };
  /** Belgenin birimindeki (ya da kurum geneli) rol yalın, başka birimdeki rol birim adıyla gösterilir. */
  const roleLabel = (roleName: string, unitId: string | null, unitName: string | undefined) =>
    unitId === null || documentUnits.includes(unitId) ? roleName : `${roleName} · ${unitName ?? "Başka birim"}`;

  for (const row of assignments) {
    const entry = bucketFor(row.user);
    entry.assignments.push(row);
    entry.labels.add(roleLabel(row.role.name, row.unitId, row.unit?.name));
  }
  for (const row of delegations) {
    const entry = bucketFor(row.toUser);
    entry.delegations.push(row);
    entry.labels.add(`${roleLabel(row.role.name, row.unitId, row.unit?.name)} (vekaleten: ${row.fromUser.displayName})`);
  }
  for (const row of overrides) {
    const entry = bucketFor(row.user);
    entry.overrides.push(row);
    if (row.effect === "ALLOW") entry.labels.add("Özel yetki");
  }
  for (const row of documentGrants) {
    const entry = bucketFor(row.user);
    entry.documentGrants.push(row);
    entry.labels.add("Belge erişimi");
  }
  for (const row of members) {
    const entry = bucketFor(row.user);
    entry.membership = row.permissions;
    entry.labels.add("Alan üyesi");
  }
  if (owner) bucketFor(owner).labels.add("Alan sahibi");
  for (const user of publicUsers) bucketFor(user);

  const candidates: Array<AssigneeCandidate & { nearby: boolean }> = [];
  for (const entry of buckets.values()) {
    if (entry.user.id === requesterId) continue;
    const subject = assembleSubject(
      entry.user.id,
      { role: entry.user.role, assignments: entry.assignments, overrides: entry.overrides, delegations: entry.delegations, documentGrants: entry.documentGrants, units },
      [{ id: space.id, ownerId: space.ownerId, visibility: space.visibility, memberPermissions: entry.membership }],
    );
    const context = documentContext(existingAccessOnly ? document : { ...document, assigneeId: entry.user.id }, space, units);
    if (!canSee(subject, context).allowed) continue;
    const roleUnitIds = [...entry.assignments, ...entry.delegations].map((row) => row.unitId);
    const ownUnit = roleUnitIds.find((unitId) => unitId !== null && documentUnits.includes(unitId)) ?? null;
    const unitNames = roleUnitIds
      .map((unitId) => (unitId ? units.get(unitId)?.name : undefined))
      .filter((name): name is string => Boolean(name))
      .sort((a, b) => a.localeCompare(b, "tr"));
    candidates.push({
      id: entry.user.id,
      username: entry.user.username,
      displayName: entry.user.displayName,
      roles: entry.labels.size ? [...entry.labels] : ["Şirket içi alan"],
      unit: (ownUnit && units.get(ownUnit)?.name) || unitNames[0] || null,
      nearby: roleUnitIds.some((unitId) => unitId === null || documentUnits.includes(unitId)),
    });
  }
  // Önce belgenin birimindeki (veya kurum geneli) rol sahipleri, sonra diğer birimler birim adına göre; grup içinde ada göre.
  candidates.sort((a, b) => Number(b.nearby) - Number(a.nearby) || (a.unit ?? "").localeCompare(b.unit ?? "", "tr") || a.displayName.localeCompare(b.displayName, "tr"));
  return candidates.map(({ id, username, displayName, roles, unit }) => ({ id, username, displayName, roles, unit }));
}
