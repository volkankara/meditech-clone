import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { loadDocumentAccess } from "../access/guard.js";
import { documentAccessFrom, documentVisibilitySql } from "../access/sql.js";
import { loadSubject } from "../access/subject.js";
import { isPermissionKey } from "../access/catalog.js";
import { findGrant } from "../access/policy.js";
import { notificationLabels, notificationPayload, notificationPreferenceKey, defaultNotificationPreferences, expiryReminderWindow, type NotificationPayload, type NotificationKind } from "../dms/notifications.js";
import { documentCursor, parseDocumentCursor } from "../dms/search-query.js";
import { AppError, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";

/** Called inside the originating workflow/job transaction: rollback cannot leave a phantom event. */
export async function enqueueDocumentNotification(tx: Prisma.TransactionClient, key: string, input: NotificationPayload) {
  const payload = notificationPayload.parse(input);
  await tx.dmsOutbox.upsert({ where: { uniqueKey: `notification:${key}` }, update: {}, create: { uniqueKey: `notification:${key}`, eventName: "DOCUMENT_NOTIFICATION", payload } });
}

/** Terminal failures only; retryable failures do not spam recipients. Called under the job's fencing transaction. */
export async function enqueueProcessingFailureNotification(tx: Prisma.TransactionClient, jobId: string, versionId: string, attempt: number) {
  const version = await tx.documentVersion.findUniqueOrThrow({ where: { id: versionId }, include: { document: true } });
  const document = version.document;
  if (document.currentVersionId !== versionId) return;
  await enqueueDocumentNotification(tx, `processing-failed:${jobId}:${attempt}`, {
    documentId: document.id, kind: "PROCESSING_FAILED", expectedVersionId: versionId,
    recipientIds: [...new Set([document.createdById, ...(document.assigneeId ? [document.assigneeId] : [])])],
  });
}

/** At most 50 documents per transaction, with durable deduplication across processes/restarts.
 * Expiry belongs to document metadata, not retention. One notice per date to creator/current assignee.
 */
export async function enqueueExpiryRemindersOnce(now = new Date()): Promise<number> {
  const { today, through } = expiryReminderWindow(now);
  return prisma.$transaction(async (tx) => {
    const documents = await tx.$queryRaw<Array<{ id: string; expiry: string; createdById: string; assigneeId: string | null }>>(Prisma.sql`
      SELECT d."id", d."expiry", d."createdById", d."assigneeId" FROM "Document" d
      JOIN "SharedSpace" s ON s."id" = d."spaceId"
      WHERE d."deletedAt" IS NULL AND s."deletedAt" IS NULL AND s."closedAt" IS NULL AND s."provisioningStatus" = 'ACTIVE'
        AND d."status" NOT IN ('ARCHIVED', 'CANCELLED', 'REJECTED') AND d."expiry" >= ${today} AND d."expiry" <= ${through}
        AND d."expiry" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        AND NOT EXISTS (SELECT 1 FROM "DmsOutbox" e WHERE e."uniqueKey" = 'notification:expiry:' || d."id"::text || ':' || d."expiry")
      ORDER BY d."expiry", d."id" LIMIT 50 FOR UPDATE OF d SKIP LOCKED
    `);
    for (const document of documents) {
      // Legacy malformed dates must not abort delivery for the other valid documents.
      const input = notificationPayload.safeParse({ documentId: document.id, kind: "EXPIRY_APPROACHING", expectedExpiry: document.expiry,
        recipientIds: [...new Set([document.createdById, ...(document.assigneeId ? [document.assigneeId] : [])])] });
      if (input.success) await enqueueDocumentNotification(tx, `expiry:${document.id}:${document.expiry}`, input.data);
      else {
        // Durable poison marker avoids repeatedly selecting malformed legacy rows ahead of valid reminders.
        const uniqueKey = `notification:expiry:${document.id}:${document.expiry}`;
        await tx.dmsOutbox.upsert({ where: { uniqueKey }, update: {}, create: {
          uniqueKey, eventName: "DOCUMENT_NOTIFICATION", payload: { documentId: document.id, kind: "EXPIRY_APPROACHING" },
          status: "FAILED", deadLetterAt: new Date(), error: "NOTIFICATION_EXPIRY_INVALID",
        } });
      }
    }
    return documents.length;
  });
}

/** One bounded recipient batch, delivery receipts and progress commit together; process death rolls all back.
 * No external I/O/lease is needed. SKIP LOCKED and (eventId,userId) uniqueness fence concurrent workers/replays.
 */
export async function deliverDocumentNotificationsOnce(eventId?: string, maxAttempts = 5): Promise<boolean> {
  let failedBatch: { id: string; deliveryCursor: string | null } | null = null;
  try {
    return await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string; payload: Prisma.JsonValue; deliveryCursor: string | null }>>(Prisma.sql`
      SELECT "id", "payload", "deliveryCursor" FROM "DmsOutbox" WHERE "eventName" = 'DOCUMENT_NOTIFICATION'
        AND "status" = 'QUEUED' AND "deadLetterAt" IS NULL AND "nextAttemptAt" <= timezone('utc', now())
        ${eventId ? Prisma.sql`AND "id" = ${eventId}::uuid` : Prisma.empty}
      ORDER BY "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1
    `);
    const event = rows[0]; if (!event) return false;
    failedBatch = { id: event.id, deliveryCursor: event.deliveryCursor };
    const parsed = notificationPayload.safeParse(event.payload);
    if (!parsed.success) {
      await tx.dmsOutbox.update({ where: { id: event.id }, data: { status: "FAILED", error: "NOTIFICATION_PAYLOAD_INVALID", deadLetterAt: new Date() } });
      return true;
    }
    const payload = parsed.data;
    if (payload.kind === "TASK_ASSIGNED" && (!payload.expectedTaskBatchId || !await tx.documentTaskBatch.count({ where: { id: payload.expectedTaskBatchId, documentId: payload.documentId, status: "OPEN", tasks: { some: { status: "OPEN", userId: { in: payload.recipientIds ?? [] } } }, document: { currentVersionId: { not: null } } } }))) {
      await tx.dmsOutbox.update({ where: { id: event.id }, data: { status: "READY", completedAt: new Date() } });
      return true;
    }
    const document = await tx.document.findUnique({ where: { id: payload.documentId }, include: { space: true, currentVersion: true } });
    if (!document || document.deletedAt || document.space.deletedAt ||
      (payload.expectedExpiry && (payload.expectedExpiry !== document.expiry || document.expiry < expiryReminderWindow(new Date()).today || ["ARCHIVED", "CANCELLED", "REJECTED"].includes(document.status))) ||
      (payload.kind === "READ_REQUESTED" && (payload.expectedVersionId !== document.releasedVersionId || document.space.closedAt || ["ARCHIVED", "CANCELLED"].includes(document.status))) ||
      (payload.kind === "PROCESSING_FAILED" && payload.expectedVersionId && (payload.expectedVersionId !== document.currentVersionId || document.currentVersion?.processing !== "FAILED"))) {
      await tx.dmsOutbox.update({ where: { id: event.id }, data: { status: "READY", completedAt: new Date() } });
      return true;
    }
    const sodSetting = payload.taskAction === "approve" ? await tx.systemSetting.findUnique({ where: { key: "separationOfDuties" } }) : null;
    const separationOfDuties = typeof sodSetting?.value === "boolean" ? sodSetting.value : true;
    const workflowStep = payload.taskAction && document.workflowId
      ? await tx.workflowStep.findUnique({ where: { workflowId_order: { workflowId: document.workflowId, order: document.workflowStep } } }) : null;
    const users = await tx.user.findMany({ where: {
      status: "ACTIVE", deletedAt: null, ...(payload.recipientIds ? { id: { in: payload.recipientIds, ...(event.deliveryCursor ? { gt: event.deliveryCursor } : {}) } } : event.deliveryCursor ? { id: { gt: event.deliveryCursor } } : {}),
    }, orderBy: { id: "asc" }, take: 51, select: { id: true, notificationPreference: true } });
    for (const user of users.slice(0, 50)) {
      if (user.id === payload.actorId || !(user.notificationPreference ?? defaultNotificationPreferences)[notificationPreferenceKey(payload.kind)]) continue;
      try {
        const access = await loadDocumentAccess(document.id, user.id, payload.taskAction ?? "view", undefined, tx);
        if (payload.kind === "READ_REQUESTED" && !await tx.releaseReadReceipt.count({ where: { versionId: payload.expectedVersionId, userId: user.id, acknowledgedAt: null, withdrawnAt: null } })) continue;
        // An explicit assignment must still be this user's task when delayed delivery runs.
        if ((payload.kind === "ASSIGNED" || payload.taskAction) && document.assigneeId && document.assigneeId !== user.id) continue;
        if (payload.kind === "ASSIGNED" && document.assigneeId !== user.id) continue;
        if (payload.taskAction === "approve" && separationOfDuties && access.context.governed && document.createdById === user.id) continue;
        // The workflow transition itself also checks its configured step permission, not only the generic action.
        if (payload.taskAction && document.workflowId && (!workflowStep || workflowStep.status !== document.status ||
          (isPermissionKey(workflowStep.permission) && !findGrant(access.subject, access.context, workflowStep.permission)))) continue;
        await tx.notification.createMany({ data: [{ eventId: event.id, userId: user.id, documentId: document.id, kind: payload.kind }], skipDuplicates: true });
      } catch (error) {
        if (!(error instanceof AppError) || ![403, 404, 409].includes(error.statusCode)) throw error;
      }
    }
    await tx.dmsOutbox.update({ where: { id: event.id }, data: users.length > 50
      ? { deliveryCursor: users[49].id, attempts: 0, error: "" }
      : { status: "READY", completedAt: new Date(), deliveryCursor: users.at(-1)?.id ?? event.deliveryCursor, attempts: 0, error: "" } });
    return true;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15_000, maxWait: 5_000 });
  } catch (error) {
    const batch = failedBatch as { id: string; deliveryCursor: string | null } | null;
    if (batch) {
      // The failed transaction already rolled receipts/progress back. Never penalize a concurrently advanced batch.
      await prisma.$executeRaw(Prisma.sql`UPDATE "DmsOutbox" SET "attempts" = "attempts" + 1,
        "status" = CASE WHEN "attempts" + 1 >= ${maxAttempts} THEN 'FAILED'::"ProcessingStatus" ELSE 'QUEUED'::"ProcessingStatus" END,
        "deadLetterAt" = CASE WHEN "attempts" + 1 >= ${maxAttempts} THEN timezone('utc', now()) ELSE NULL END,
        "nextAttemptAt" = timezone('utc', now()) + LEAST(300000, 1000 * power(2, LEAST("attempts" + 1, 18))) * interval '1 millisecond',
        "error" = 'NOTIFICATION_DELIVERY_FAILED'
        WHERE "id" = ${batch.id}::uuid AND "status" = 'QUEUED' AND "deadLetterAt" IS NULL
          AND "deliveryCursor" IS NOT DISTINCT FROM ${batch.deliveryCursor}::uuid`);
    }
    throw error;
  }
}

/** Reuse the central SQL visibility projection BEFORE count/limit; revoked content cannot leak through badges. */
async function notificationScope(tx: Prisma.TransactionClient, userId: string) {
  const now = new Date();
  const subject = await loadSubject(userId, { now }, tx);
  const from = Prisma.sql`"Notification" n JOIN (${documentAccessFrom(userId)}) ON d."id" = n."documentId"`;
  const where = Prisma.sql`n."userId" = ${userId}::uuid AND ${documentVisibilitySql(subject, now)}
    AND (n.kind <> 'READ_REQUESTED' OR (s."closedAt" IS NULL AND d.status NOT IN ('ARCHIVED','CANCELLED') AND EXISTS (
      SELECT 1 FROM "ReleaseReadReceipt" r JOIN "DmsOutbox" e ON e.id = n."eventId"
      WHERE r."versionId" = d."releasedVersionId" AND r."userId" = n."userId" AND r."acknowledgedAt" IS NULL
        AND r."withdrawnAt" IS NULL AND e.payload->>'expectedVersionId' = r."versionId"::text)))`;
  return { from, where };
}

export async function listNotifications(userId: string, unread = false, after?: string) {
  return prisma.$transaction(async (tx) => {
    const { from, where } = await notificationScope(tx, userId);
    const fingerprint = createHash("sha256").update(JSON.stringify({ kind: "notifications", userId, unread, size: 30 })).digest("hex");
    const cursor = after ? parseDocumentCursor(after, fingerprint) : null;
    const filter = Prisma.sql`${where} ${unread ? Prisma.sql`AND n."readAt" IS NULL` : Prisma.empty}`;
    if (cursor) {
      const anchor = await tx.$queryRaw<Array<{ createdAt: Date }>>(Prisma.sql`SELECT n."createdAt" FROM ${from} WHERE ${filter} AND n."id" = ${cursor.id}::uuid`);
      if (!anchor.length || anchor[0].createdAt.toISOString() !== cursor.at) throw notFound();
    }
    const count = await tx.$queryRaw<Array<{ total: bigint; unread: bigint }>>(Prisma.sql`SELECT count(*) AS total, count(*) FILTER (WHERE n."readAt" IS NULL) AS unread FROM ${from} WHERE ${where}`);
    const rows = await tx.$queryRaw<Array<{ id: string; documentId: string; title: string; number: string; kind: NotificationKind; readAt: Date | null; createdAt: Date }>>(Prisma.sql`
      SELECT n."id", n."documentId", d."title", d."number", n."kind", n."readAt", n."createdAt" FROM ${from} WHERE ${filter}
      ${cursor ? Prisma.sql`AND (n."createdAt", n."id") < (${cursor.at}::timestamp, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY n."createdAt" DESC, n."id" DESC LIMIT 31
    `);
    const page = rows.slice(0, 30);
    return { notifications: page.map((row) => ({ ...row, message: notificationLabels[row.kind] })), total: Number(unread ? count[0].unread : count[0].total), unreadCount: Number(count[0].unread), nextCursor: rows.length > 30 ? documentCursor(page[29].id, page[29].createdAt, fingerprint) : null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function markNotificationRead(userId: string, id: string) {
  return prisma.$transaction(async (tx) => {
    const { from, where } = await notificationScope(tx, userId);
    const visible = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT n."id" FROM ${from} WHERE ${where} AND n."id" = ${id}::uuid`);
    if (!visible.length) throw notFound();
    await tx.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    return { read: true };
  });
}
