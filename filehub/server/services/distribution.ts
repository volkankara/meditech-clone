import type { DocumentDistribution, Prisma } from "@prisma/client";
import type { DocumentAccess } from "../access/guard.js";
import { notificationPayload } from "../dms/notifications.js";
import { taskCandidates } from "./document-tasks.js";

export function nextReview(days: number | null, start = new Date()) {
  if (!days) return null;
  const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul" }).format(start);
  const next = new Date(localDate + "T00:00:00Z");
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function releaseActive(access: DocumentAccess) {
  return !access.space.closedAt && !["ARCHIVED", "CANCELLED"].includes(access.document.status);
}

type Candidates = Awaited<ReturnType<typeof taskCandidates>>;

export function audience(plan: Pick<DocumentDistribution, "userIds" | "unitIds">, candidates: Candidates) {
  const members = candidates.groups.filter(group => plan.unitIds.includes(group.id)).flatMap(group => group.userIds);
  const wanted = new Set([...plan.userIds, ...members]);
  return candidates.users.filter(user => wanted.has(user.id)).map(user => user.id);
}

// The document row is locked by both the publisher and the distribution editor.
export async function issueReadReceipts(tx: Prisma.TransactionClient, documentId: string, versionId: string, users: string[], readDays: number | null) {
  if (!users.length) return;
  const dueOn = nextReview(readDays);
  const notificationKey = (userId: string) => `notification:release:${versionId}:${userId}`;
  const restored = await tx.releaseReadReceipt.updateManyAndReturn({
    where: { versionId, userId: { in: users }, withdrawnAt: { not: null }, acknowledgedAt: null },
    data: { withdrawnAt: null, dueOn }, select: { userId: true },
  });
  if (restored.length) {
    const existing = await tx.dmsOutbox.updateManyAndReturn({
      where: { uniqueKey: { in: restored.map(r => notificationKey(r.userId)) } },
      data: { status: "QUEUED", deliveryCursor: null, completedAt: null, deadLetterAt: null, attempts: 0, error: "", nextAttemptAt: new Date() },
      select: { id: true },
    });
    await tx.notification.updateMany({ where: { eventId: { in: existing.map(e => e.id) } }, data: { readAt: null } });
  }
  const added = await tx.releaseReadReceipt.createManyAndReturn({
    data: users.map(userId => ({ versionId, userId, dueOn })), skipDuplicates: true, select: { userId: true },
  });
  if (!added.length) return;
  await tx.dmsOutbox.createMany({ data: added.map(({ userId }) => ({
    eventName: "DOCUMENT_NOTIFICATION", uniqueKey: notificationKey(userId),
    payload: notificationPayload.parse({ documentId, kind: "READ_REQUESTED", expectedVersionId: versionId, recipientIds: [userId] }),
  })), skipDuplicates: true });
}

export async function distributeOnApproval(tx: Prisma.TransactionClient, access: DocumentAccess, versionId: string) {
  const plan = await tx.documentDistribution.findUnique({ where: { documentId: access.document.id } });
  if (!plan) return;
  // Publication clears the workflow assignee. Evaluate recipients against that new state.
  const published: DocumentAccess = { ...access, document: { ...access.document, status: "APPROVED", assigneeId: null } };
  const candidates = await taskCandidates(published, null, tx);
  await issueReadReceipts(tx, plan.documentId, versionId, audience(plan, candidates), plan.readDays);
  await tx.documentDistribution.update({ where: { documentId: plan.documentId }, data: { nextReviewAt: nextReview(plan.reviewDays) } });
}

