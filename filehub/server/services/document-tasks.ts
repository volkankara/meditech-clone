import { Prisma } from "@prisma/client";
import { assigneeCandidates } from "../access/assignees.js";
import type { DocumentAccess } from "../access/guard.js";
import { activeWindow } from "../access/subject.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";

export async function taskCandidates(access: DocumentAccess, userId: string | null, db: Prisma.TransactionClient = prisma) {
  const users = await assigneeCandidates(access, userId, true, db);
  const assignments = await db.userRoleAssignment.findMany({ where: { ...activeWindow(new Date()), unitId: { not: null }, userId: { in: users.map((user) => user.id) } }, include: { unit: { select: { id: true, name: true } } } });
  const groups = new Map<string, { id: string; name: string; userIds: string[] }>();
  for (const row of assignments) {
    if (!row.unit) continue;
    const group = groups.get(row.unit.id) ?? { ...row.unit, userIds: [] };
    if (!group.userIds.includes(row.userId)) group.userIds.push(row.userId);
    groups.set(group.id, group);
  }
  return { users, groups: [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, "tr")) };
}

/** Lock order is document, then batch. All task mutations and workflow advancement use this order. */
export async function lockTaskDocument(tx: Prisma.TransactionClient, access: DocumentAccess, revision: number) {
  if (revision !== access.document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
  const rows = await tx.$queryRaw<Array<{ revision: number }>>(Prisma.sql`SELECT "revision" FROM "Document" WHERE "id" = ${access.document.id}::uuid AND "deletedAt" IS NULL FOR UPDATE`);
  if (rows[0]?.revision !== revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
}
export function currentTaskWhere(document: DocumentAccess["document"]) {
  return { documentId: document.id, versionId: document.currentVersionId ?? "00000000-0000-0000-0000-000000000000", documentStatus: document.status, workflowStep: document.workflowStep, status: "OPEN" };
}
export async function assertTasksCompleted(tx: Prisma.TransactionClient, document: DocumentAccess["document"]) {
  if (await tx.documentTaskBatch.count({ where: currentTaskWhere(document) })) throw new AppError(409, "DOCUMENT_TASKS_PENDING", "Bu aşamadaki çoklu görevler tamamlanmadan iş akışı ilerletilemez.");
}
export const activeTaskSql = (userId: string) => Prisma.sql`EXISTS (
  SELECT 1 FROM "DocumentTask" dt JOIN "DocumentTaskBatch" tb ON tb."id" = dt."batchId"
  WHERE dt."userId" = ${userId}::uuid AND dt."status" = 'OPEN' AND tb."status" = 'OPEN'
    AND tb."documentId" = d."id" AND tb."versionId" = d."currentVersionId"
    AND tb."documentStatus" = d."status" AND tb."workflowStep" = d."workflowStep"
)`;
