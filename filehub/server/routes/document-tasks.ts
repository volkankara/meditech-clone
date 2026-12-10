import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { loadDocumentAccess } from "../access/guard.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { currentTaskWhere, lockTaskDocument, taskCandidates } from "../services/document-tasks.js";
import { enqueueDocumentNotification } from "../services/notifications.js";

const params = z.object({ id: z.string().uuid() });
const taskParams = params.extend({ batchId: z.string().uuid() });
const assignment = z.object({ revision: z.number().int().positive(), userIds: z.array(z.string().uuid()).max(100).default([]), unitIds: z.array(z.string().uuid()).max(30).default([]), policy: z.enum(["ALL", "ANY"]), note: z.string().trim().max(1000).default("") }).strict();
const completion = z.object({ revision: z.number().int().positive(), response: z.string().trim().max(1000).default("") }).strict();

export async function documentTaskRoutes(app: FastifyInstance) {
  app.get("/api/dms/documents/:id/task-candidates", { preHandler: [requireAuth] }, async (request) => {
    const { id } = params.parse(request.params);
    return taskCandidates(await loadDocumentAccess(id, request.auth!.userId, "assign", request), request.auth!.userId);
  });
  app.get("/api/dms/documents/:id/tasks", { preHandler: [requireAuth] }, async (request) => {
    const { id } = params.parse(request.params);
    const access = await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    const rows = await prisma.documentTaskBatch.findMany({ where: { documentId: id, ...(!access.permissions.includes("document.view_history") ? currentTaskWhere(access.document) : {}) }, orderBy: { createdAt: "desc" }, take: 50, include: { createdBy: { select: { displayName: true } }, tasks: { include: { user: { select: { displayName: true } } }, orderBy: { id: "asc" } } } });
    return { userId: request.auth!.userId, batches: rows.map((row) => ({ ...row, status: row.status === "OPEN" && (row.versionId !== access.document.currentVersionId || row.documentStatus !== access.document.status || row.workflowStep !== access.document.workflowStep) ? "EXPIRED" : row.status })) };
  });
  app.post("/api/dms/documents/:id/tasks", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = params.parse(request.params); const body = assignment.parse(request.body);
    const access = await loadDocumentAccess(id, request.auth!.userId, "assign", request);
    if (!access.document.currentVersionId || ["APPROVED", "ARCHIVED", "CANCELLED"].includes(access.document.status)) throw new AppError(409, "DOCUMENT_TASK_STATE", "Bu durumda görev açılamaz.");
    const candidates = await taskCandidates(access, request.auth!.userId);
    const eligible = new Set(candidates.users.map((user) => user.id)); const groups = candidates.groups.filter((group) => body.unitIds.includes(group.id));
    if (groups.length !== new Set(body.unitIds).size || body.userIds.some((userId) => !eligible.has(userId))) throw forbidden("Görev alıcılarının mevcut belge erişimi olmalı.");
    const recipients = [...new Set([...body.userIds, ...groups.flatMap((group) => group.userIds)])];
    if (!recipients.length || recipients.length > 100) throw new AppError(400, "DOCUMENT_TASK_RECIPIENTS", "1–100 görev alıcısı seçin.");
    const result = await prisma.$transaction(async (tx) => {
      await lockTaskDocument(tx, access, body.revision);
      const stale = { documentId: id, status: "OPEN", NOT: currentTaskWhere(access.document) };
      await tx.documentTaskBatch.updateMany({ where: stale, data: { status: "CANCELLED", completedAt: new Date() } });
      if (await tx.documentTaskBatch.count({ where: { documentId: id, status: "OPEN" } })) throw new AppError(409, "DOCUMENT_TASKS_ACTIVE", "Önce mevcut görev listesini tamamlayın veya iptal edin.");
      const batch = await tx.documentTaskBatch.create({ data: { documentId: id, versionId: access.document.currentVersionId!, documentStatus: access.document.status, workflowStep: access.document.workflowStep, policy: body.policy, note: body.note, createdById: request.auth!.userId, tasks: { create: recipients.map((userId) => ({ userId, sourceGroup: groups.filter((group) => group.userIds.includes(userId)).map((group) => group.name).join(", ").slice(0, 250) })) } } });
      await tx.document.update({ where: { id }, data: { revision: { increment: 1 } } });
      for (const userId of recipients) await enqueueDocumentNotification(tx, `task:${batch.id}:${userId}`, { documentId: id, kind: "TASK_ASSIGNED", recipientIds: [userId], expectedTaskBatchId: batch.id, actorId: request.auth!.userId });
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_TASKS_ASSIGNED", objectId: id, spaceId: access.space.id, metadata: { batchId: batch.id, policy: body.policy, recipients, unitIds: body.unitIds } }), tx);
      return { id: batch.id };
    }); reply.code(201); return result;
  });
  for (const action of ["complete", "cancel"] as const) app.post(`/api/dms/documents/:id/tasks/:batchId/${action}`, { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id, batchId } = taskParams.parse(request.params); const body = completion.parse(request.body);
    const access = await loadDocumentAccess(id, request.auth!.userId, action === "cancel" ? "assign" : undefined, request);
    if (access.space.closedAt) throw new AppError(409, "SPACE_CLOSED", "Kapalı alanda görev değiştirilemez.");
    return prisma.$transaction(async (tx) => {
      await lockTaskDocument(tx, access, body.revision);
      const batch = await tx.documentTaskBatch.findFirst({ where: { ...currentTaskWhere(access.document), id: batchId }, include: { tasks: true } });
      if (!batch) throw notFound("Etkin görev listesi bulunamadı.");
      const now = new Date();
      if (action === "cancel") {
        await tx.documentTaskBatch.update({ where: { id: batchId }, data: { status: "CANCELLED", completedAt: now } });
        await tx.documentTask.updateMany({ where: { batchId, status: "OPEN" }, data: { status: "SKIPPED" } });
      } else {
        const task = batch.tasks.find((row) => row.userId === request.auth!.userId);
        if (!task) throw forbidden("Yalnız kendi görevinizi tamamlayabilirsiniz.");
        if (task.status !== "OPEN") throw new AppError(409, "DOCUMENT_TASK_COMPLETED", "Bu görev zaten tamamlandı.");
        await tx.documentTask.update({ where: { id: task.id }, data: { status: "DONE", response: body.response, completedAt: now } });
        if (batch.policy === "ANY" || batch.tasks.every((row) => row.id === task.id || row.status === "DONE")) {
          await tx.documentTaskBatch.update({ where: { id: batchId }, data: { status: "COMPLETED", completedAt: now } });
          await tx.documentTask.updateMany({ where: { batchId, status: "OPEN" }, data: { status: "SKIPPED" } });
        }
      }
      await tx.document.update({ where: { id }, data: { revision: { increment: 1 } } });
      await createActivityAudit(auditEntry(request, { action: action === "cancel" ? "DOCUMENT_TASKS_CANCELLED" : "DOCUMENT_TASK_COMPLETED", objectId: id, spaceId: access.space.id, metadata: { batchId } }), tx);
      return { ok: true };
    });
  });
}
