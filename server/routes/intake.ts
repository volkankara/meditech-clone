import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { requireSystemAdmin } from "../access/guard.js";
import { gmailConfigured } from "../dms/gmail.js";
import { DocumentStorage } from "../dms/storage.js";
import { queueQuery } from "../dms/queue-query.js";
import { AppError, notFound } from "../lib/errors.js";
import { hasPermission, Permission } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { getSpaceAccess, requireSpacePermission } from "../services/access.js";
import { writeAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { listIntakeDocuments, serializeVersion } from "../services/documents.js";
import { documentTypeCatalogue } from "../services/document-types.js";
import { classifyAndRoute, gmailConfigFrom, importGmailAttachments, setupDepartments } from "../services/intake.js";
import { getIntakeReadAccess, listAccessibleIntakeSpaces } from "../services/intake-access.js";

const departmentsSchema = z.object({
  names: z.array(z.string().trim().min(1).max(80)).min(1).max(20),
  quotaBytes: z.coerce.bigint().min(256n * 1024n ** 2n).max(1024n ** 4n),
}).strict();
const intakeParams = z.object({ id: z.string().uuid() });
const ruleSchema = z.object({
  type: z.string().trim().min(1).max(80),
  targetSpaceId: z.string().uuid(),
  automatic: z.boolean().default(false),
}).strict();
const routeSchema = z.object({
  documentId: z.string().uuid(),
  targetSpaceId: z.string().uuid().optional(),
  type: z.string().trim().min(1).max(80).optional(),
}).strict().refine((value) => !value.targetSpaceId || value.type, { message: "Hedef seçildiğinde belge türü de doğrulanmalıdır.", path: ["type"] });

export async function intakeRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  const storage = new DocumentStorage(nextcloud);

  app.post("/api/dms/departments", {
    preHandler: [requireSystemAdmin, requireCsrf],
    config: { rateLimit: { max: 10, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const body = departmentsSchema.parse(request.body);
    const result = await setupDepartments(nextcloud, config, request, request.auth!.userId, body.names, body.quotaBytes);
    return reply.code(201).send(result);
  });

  app.get("/api/dms/intake", { preHandler: [requireAuth] }, async (request) => listAccessibleIntakeSpaces(request.auth!.userId));

  app.get("/api/dms/intake/:id", { preHandler: [requireAuth] }, async (request) => {
    const { id } = intakeParams.parse(request.params);
    const query = queueQuery.omit({ space: true }).parse(request.query);
    const access = await getIntakeReadAccess(id, request.auth!.userId);
    if (access.space.kind !== "INTAKE") throw notFound("Belge kabul alanı bulunamadı.");
    const [rules, page] = await Promise.all([
      access.documentOnly ? Promise.resolve([]) : prisma.routingRule.findMany({ where: { intakeSpaceId: id }, include: { targetSpace: { select: { id: true, name: true, kind: true } } }, orderBy: { documentType: "asc" } }),
      listIntakeDocuments(request.auth!.userId, id, query, config),
    ]);
    const gmail = gmailConfigFrom(config);
    return {
      space: { id: access.space.id, name: access.space.name, closedAt: access.space.closedAt },
      canManage: access.isOwner,
      documentOnly: access.documentOnly,
      canWrite: !access.space.closedAt && hasPermission(access.permissions, Permission.EDIT),
      canUpload: !access.space.closedAt && hasPermission(access.permissions, Permission.UPLOAD),
      gmailConfigured: !access.documentOnly && gmailConfigured(gmail) && gmail.intakeSpaceId === id,
      gmailEnabled: !access.documentOnly && config.DMS_GMAIL_INTAKE_ENABLED,
      rules: rules.map((rule) => ({ id: rule.id, documentType: rule.documentType, automatic: rule.automatic, target: rule.targetSpace })),
      total: page.total, page: page.page, pages: page.pages, nextCursor: page.nextCursor,
      documents: page.documents.map(({ currentVersion, intakeRecord, ...document }) => ({
        ...document,
        currentVersion: currentVersion ? serializeVersion(currentVersion) : null,
        intake: intakeRecord,
      })),
    };
  });

  app.post("/api/dms/intake/:id/rules", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = intakeParams.parse(request.params);
    const body = ruleSchema.parse(request.body);
    if (!(await documentTypeCatalogue()).some((type) => type.name === body.type)) throw new AppError(400, "DOCUMENT_TYPE_INVALID", "Açık bir belge türü seçin.");
    const auth = request.auth!;
    const access = await getSpaceAccess(id, auth.userId);
    if (access.space.kind !== "INTAKE") throw notFound("Belge kabul alanı bulunamadı.");
    if (!access.isOwner) throw new AppError(403, "FORBIDDEN", "Yönlendirme kurallarını yalnızca belge kabul alanının sahibi değiştirebilir.");
    const target = await requireSpacePermission(body.targetSpaceId, auth.userId, Permission.UPLOAD);
    if (target.space.kind !== "SHARED") throw new AppError(400, "INTAKE_TARGET_INVALID", "Otomatik hedef bir departman ortak alanı olmalıdır.");
    const rule = await prisma.routingRule.upsert({
      where: { intakeSpaceId_documentType: { intakeSpaceId: id, documentType: body.type } },
      create: { intakeSpaceId: id, documentType: body.type, targetSpaceId: body.targetSpaceId, automatic: body.automatic },
      update: { targetSpaceId: body.targetSpaceId, automatic: body.automatic },
    });
    await writeAudit(request, { spaceId: id, action: "INTAKE_RULE_UPDATED", objectType: "space", objectId: id, objectName: access.space.name, metadata: { type: body.type, targetSpaceId: body.targetSpaceId, automatic: body.automatic } });
    return { id: rule.id, documentType: rule.documentType, automatic: rule.automatic, targetSpaceId: rule.targetSpaceId };
  });

  app.post("/api/dms/intake/:id/route", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = intakeParams.parse(request.params);
    const body = routeSchema.parse(request.body);
    const auth = request.auth!;
    const access = await requireSpacePermission(id, auth.userId, Permission.EDIT);
    if (access.space.kind !== "INTAKE") throw notFound("Belge kabul alanı bulunamadı.");
    const document = await prisma.document.findFirst({ where: { id: body.documentId, spaceId: id }, select: { id: true } });
    if (!document) throw notFound("Belge bulunamadı.");
    return classifyAndRoute(storage, config, request, auth.userId, body.documentId, body.targetSpaceId && body.type ? { targetSpaceId: body.targetSpaceId, type: body.type } : undefined);
  });

  app.post("/api/dms/intake/:id/gmail", {
    preHandler: [requireAuth, requireCsrf],
    config: { rateLimit: { max: 30, timeWindow: "1 hour" } },
  }, async (request) => {
    const { id } = intakeParams.parse(request.params);
    const auth = request.auth!;
    const access = await requireSpacePermission(id, auth.userId, Permission.UPLOAD);
    if (access.space.kind !== "INTAKE") throw notFound("Belge kabul alanı bulunamadı.");
    if (!access.isOwner) throw new AppError(403, "FORBIDDEN", "Gmail alımını yalnızca belge kabul alanının sahibi başlatabilir.");
    return importGmailAttachments(storage, config, request, auth.userId, id);
  });
}
