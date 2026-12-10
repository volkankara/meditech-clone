import type { Prisma } from "@prisma/client";
import { forbidden } from "../lib/errors.js";
import { Permission, hasPermission } from "../lib/permissions.js";
import { effectivePermissions } from "./access.js";
import { qualitySpace } from "./quality.js";

export const auditPerson = { id: true, displayName: true, username: true } as const;
export const auditQuestions = { orderBy: { position: "asc" }, select: { position: true, text: true } } as const;

export async function requireAuditPlanner(db: Prisma.TransactionClient, spaceId: string, actor: string) {
  const { permissions } = await qualitySpace(db, spaceId, actor, true);
  if (!hasPermission(permissions, Permission.EDIT)) throw forbidden("Denetim planlamak ve soru listesi yayımlamak için düzenleme yetkisi gerekiyor.");
}

export function canAddPlannedFinding(permissions: number, actor: string, auditorId: string) {
  return hasPermission(permissions, Permission.UPLOAD) && (actor === auditorId || hasPermission(permissions, Permission.EDIT));
}

export async function auditOptions(db: Prisma.TransactionClient, spaceId: string, actor: string) {
  const { space, permissions } = await qualitySpace(db, spaceId, actor);
  const canPlan = !space.closedAt && hasPermission(permissions, Permission.EDIT);
  const lists = await db.auditChecklist.findMany({ where: { spaceId }, orderBy: [{ title: "asc" }, { id: "asc" }],
    select: { id: true, title: true, versions: { orderBy: { sequence: "desc" }, take: 1, select: { id: true, sequence: true } } } });
  const checklists = lists.flatMap(({ id, title, versions }) => versions.length ? [{ id, title, latest: versions[0] }] : []);
  if (!canPlan) return { canPlan, checklists, auditors: [] };

  const members = await db.spaceMember.findMany({ where: { spaceId }, select: { userId: true, permissions: true } });
  const writerIds = members.filter(member => hasPermission(effectivePermissions(space, member.permissions, member.userId).permissions,
    Permission.VIEW | Permission.UPLOAD)).map(member => member.userId);
  const auditors = await db.user.findMany({ where: { id: { in: [space.ownerId, ...writerIds] }, status: "ACTIVE", deletedAt: null },
    select: auditPerson, orderBy: [{ displayName: "asc" }, { username: "asc" }] });
  return { canPlan, checklists, auditors };
}
