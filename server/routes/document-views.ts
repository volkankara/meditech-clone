import type { FastifyInstance } from "fastify";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { documentContext } from "../access/guard.js";
import { findGrant } from "../access/policy.js";
import { legacyGrants, loadSubject, subjectForSpace } from "../access/subject.js";
import { documentListQuery } from "../dms/search-query.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { auditEntry, createActivityAudit } from "../services/audit.js";
import { listDocuments } from "../services/document-search.js";
import type { AppConfig } from "../config.js";

// Pagination is viewer-specific; never persist cursors or a list of document IDs.
export const savedViewFilters = z.unknown().transform((raw, ctx) => {
  if (raw && typeof raw === "object" && ("page" in raw || "after" in raw)) { ctx.addIssue({ code: "custom", message: "Sanal klasörde sayfalama saklanamaz." }); return z.NEVER; }
  const parsed = documentListQuery.safeParse(raw);
  if (!parsed.success) { for (const issue of parsed.error.issues) ctx.addIssue({ code: "custom", message: issue.message, path: issue.path }); return z.NEVER; }
  const { page, after, ...filters } = parsed.data; void page; void after;
  return filters;
});
const viewBody = z.object({ name: z.string().trim().min(1).max(160), spaceId: z.string().uuid().nullable().default(null), filters: savedViewFilters }).strict();
const params = z.object({ id: z.string().uuid() });

async function sharedAccess(spaceId: string, userId: string, manage = false) {
  const space = await prisma.sharedSpace.findFirst({ where: { id: spaceId, deletedAt: null, kind: "SHARED", provisioningStatus: "ACTIVE" } });
  if (!space) throw notFound();
  const subject = await subjectForSpace(userId, space);
  // A virtual folder is a space-level view. OWN/ASSIGNED document grants do not expose shared folder names.
  const context = documentContext({ id: "", spaceId, createdById: "", assigneeId: null, status: "DRAFT", confidentiality: "INTERNAL", hold: false, deletedAt: null }, space, subject.units);
  if (!findGrant(subject, context, manage ? "document.manage_access" : "document.view")) throw forbidden();
  if (manage && space.closedAt) throw new AppError(409, "SPACE_CLOSED", "Kapalı alanda ortak görünüm değiştirilemez.");
  return space;
}
async function visibleView(id: string, userId: string, manage = false) {
  const view = await prisma.savedDocumentView.findUnique({ where: { id } });
  if (!view) throw notFound();
  if (view.spaceId) await sharedAccess(view.spaceId, userId, manage);
  else if (view.ownerId !== userId) throw notFound();
  return view;
}

export async function documentViewRoutes(app: FastifyInstance, config: AppConfig) {
  app.get("/api/dms/views", { preHandler: [requireAuth] }, async (request) => {
    const userId = request.auth!.userId;
    const [spaces, baseSubject] = await Promise.all([
      prisma.sharedSpace.findMany({ where: { kind: "SHARED", deletedAt: null, provisioningStatus: "ACTIVE" }, include: { members: { where: { userId }, select: { permissions: true } } } }),
      loadSubject(userId),
    ]);
    const sharedSpaces: Array<{ id: string; name: string; canManage: boolean }> = [];
    for (const space of spaces) {
      const subject = { ...baseSubject, grants: [...baseSubject.grants, ...legacyGrants(userId, [{ id: space.id, ownerId: space.ownerId, visibility: space.visibility, memberPermissions: space.members[0]?.permissions ?? null }])] };
      const context = documentContext({ id: "", spaceId: space.id, createdById: "", assigneeId: null, status: "DRAFT", confidentiality: "INTERNAL", hold: false, deletedAt: null }, space, subject.units);
      if (!findGrant(subject, context, "document.view")) continue;
      sharedSpaces.push({ id: space.id, name: space.name, canManage: !space.closedAt && Boolean(findGrant(subject, context, "document.manage_access")) });
    }
    const views = await prisma.savedDocumentView.findMany({ where: { OR: [{ ownerId: userId, spaceId: null }, { spaceId: { in: sharedSpaces.map((space) => space.id) } }] }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 1000 });
    return { views: views.map((view) => ({ ...view, canManage: view.spaceId ? sharedSpaces.find((space) => space.id === view.spaceId)?.canManage === true : true })), sharedSpaces };
  });
  app.post("/api/dms/views", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const body = viewBody.parse(request.body); const userId = request.auth!.userId;
    if (body.spaceId) await sharedAccess(body.spaceId, userId, true);
    const filters = { ...body.filters, ...(body.spaceId ? { space: body.spaceId } : {}) };
    // Reuse authoritative typed-filter validation and visibility before saving.
    await listDocuments(userId, { ...filters, page: 1 }, config);
    const view = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`saved-view:${body.spaceId ?? userId}`}))`;
      if (await tx.savedDocumentView.count({ where: body.spaceId ? { spaceId: body.spaceId } : { ownerId: userId, spaceId: null } }) >= 100) throw new AppError(409, "DOCUMENT_VIEW_LIMIT", "Bu kapsamda en fazla 100 sanal klasör oluşturulabilir.");
      const row = await tx.savedDocumentView.create({ data: { name: body.name, ownerId: userId, spaceId: body.spaceId, filters: filters as Prisma.InputJsonValue } });
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_VIEW_CREATED", objectId: row.id, spaceId: body.spaceId ?? undefined, metadata: { shared: Boolean(body.spaceId) } }), tx);
      return row;
    }); reply.code(201); return view;
  });
  app.get("/api/dms/views/:id/documents", { preHandler: [requireAuth] }, async (request) => {
    const { id } = params.parse(request.params); const view = await visibleView(id, request.auth!.userId);
    const paging = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1), after: z.string().max(2048).optional() }).strict().parse(request.query);
    const filters = savedViewFilters.parse(view.filters);
    return listDocuments(request.auth!.userId, { ...filters, ...(view.spaceId ? { space: view.spaceId } : {}), ...paging }, config);
  });
  app.post("/api/dms/views/:id/update", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = params.parse(request.params); const current = await visibleView(id, request.auth!.userId, true);
    const body = viewBody.omit({ spaceId: true }).extend({ revision: z.number().int().positive() }).parse(request.body);
    const filters = { ...body.filters, ...(current.spaceId ? { space: current.spaceId } : {}) };
    await listDocuments(request.auth!.userId, { ...filters, page: 1 }, config);
    await prisma.$transaction(async (tx) => {
      const updated = await tx.savedDocumentView.updateMany({ where: { id, revision: body.revision }, data: { name: body.name, filters: filters as Prisma.InputJsonValue, revision: { increment: 1 } } });
      if (!updated.count) throw new AppError(409, "DOCUMENT_VIEW_CHANGED", "Sanal klasör değişti. Yenileyin.");
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_VIEW_UPDATED", objectId: id, spaceId: current.spaceId ?? undefined, metadata: { shared: Boolean(current.spaceId), revision: body.revision + 1 } }), tx);
    });
    return { ok: true };
  });
  app.post("/api/dms/views/:id/delete", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = params.parse(request.params); const current = await visibleView(id, request.auth!.userId, true);
    const body = z.object({ revision: z.number().int().positive() }).strict().parse(request.body);
    await prisma.$transaction(async (tx) => {
      const removed = await tx.savedDocumentView.deleteMany({ where: { id, revision: body.revision } });
      if (!removed.count) throw new AppError(409, "DOCUMENT_VIEW_CHANGED", "Sanal klasör değişti. Yenileyin.");
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_VIEW_DELETED", objectId: id, spaceId: current.spaceId ?? undefined, metadata: { shared: Boolean(current.spaceId), revision: body.revision } }), tx);
    });
    return { ok: true };
  });
}
