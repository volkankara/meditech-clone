import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import mammoth from "mammoth";
import type { AppConfig } from "../config.js";
import { assertDocumentVersionAccess, loadDocumentAccess, requireSystemAdmin } from "../access/guard.js";
import { subjectForSpace } from "../access/subject.js";
import { findGrant } from "../access/policy.js";
import { parseDocumentMetadata } from "../dms/domain.js";
import { resolveErpCompanyMetadata } from "../services/erp-companies.js";
import { fieldDefinitionsSchema } from "../dms/dynamic-metadata.js";
import { inspectTemplate, renderTemplate, templateBindingsSchema, validateTemplateBindings } from "../dms/templates.js";
import { validateDocumentFile } from "../dms/files.js";
import { assertScannedVersion, MalwareScanner } from "../dms/malware.js";
import { DocumentStorage } from "../dms/storage.js";
import { storageCommitFingerprint } from "../dms/storage-commit-receipt.js";
import { documentUploadAdmission } from "../dms/upload-admission.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { createActivityAudit, auditEntry } from "../services/audit.js";
import { createDocument, requireMountPoint, spaceCreateContext } from "../services/documents.js";
import { resolveDocumentMetadata } from "../services/document-types.js";
import { assertNoActiveStorageOperation } from "../services/storage-operations.js";

const idParams = z.object({ id: z.string().uuid() });
const definitionInput = z.object({ name: z.string().trim().min(1).max(120), sourceVersionId: z.string().uuid(), typeSchemaId: z.string().uuid(), bindings: templateBindingsSchema, active: z.boolean().default(true) }).strict();
const generationInput = z.object({ templateVersionId: z.string().uuid(), spaceId: z.string().uuid(), metadata: z.unknown(), requestId: z.string().uuid() }).strict();

export async function documentTemplateRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  const storage = new DocumentStorage(nextcloud), scanner = new MalwareScanner(config);
  const uploads = documentUploadAdmission(app, config);
  const { run: _run, ...uploadHooks } = uploads; void _run;
  async function sourceFile(versionId: string, request: FastifyRequest) {
    const version = await prisma.documentVersion.findUnique({ where: { id: versionId } });
    if (!version) throw notFound();
    const access = await loadDocumentAccess(version.documentId, request.auth!.userId, "download", request);
    assertDocumentVersionAccess(access, version.id, request);
    if (version.mime !== "application/vnd.openxmlformats-officedocument.wordprocessingml.document") throw new AppError(400, "TEMPLATE_DOCX_REQUIRED", "Şablon için bir DOCX dosyası seçin.");
    assertScannedVersion(version, config);
    await prisma.$transaction((tx) => assertNoActiveStorageOperation(tx, version.documentId));
    const response = await storage.get(requireMountPoint(access.space), version.storagePath, AbortSignal.timeout(30_000));
    if (!response.body) throw new AppError(502, "TEMPLATE_FILE_UNAVAILABLE", "Şablon dosyası okunamadı.");
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > config.DMS_MAX_DOCUMENT_BYTES) throw new AppError(413, "DOCUMENT_TOO_LARGE", "Şablon dosyası boyut sınırını aşıyor.");
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    const bytes = Buffer.concat(chunks);
    if (createHash("sha256").update(bytes).digest("hex") !== version.sha256) throw new AppError(409, "TEMPLATE_FILE_CHANGED", "Şablon dosyası kayıtlı sürümle eşleşmiyor.");
    return { version, bytes };
  }
  async function catalogue(request: FastifyRequest, includeInactive: boolean) {
    const definitions = await prisma.documentTemplate.findMany({ where: includeInactive ? {} : { active: true }, orderBy: [{ name: "asc" }, { id: "asc" }], take: 101,
      include: { versions: { orderBy: { version: "desc" }, take: 1, include: { typeSchema: { include: { definition: true } }, sourceVersion: { select: { documentId: true, filename: true } } } } } });
    if (definitions.length > 100) throw new AppError(422, "TEMPLATE_CATALOGUE_LIMIT", "Şablon kataloğu 100 kaydı aşıyor; kullanılmayan şablonları kapatın.");
    const result = [];
    for (const definition of definitions) {
      const version = definition.versions[0]; if (!version) continue;
      try {
        const access = await loadDocumentAccess(version.sourceVersion.documentId, request.auth!.userId, "download");
        assertDocumentVersionAccess(access, version.sourceVersionId);
      }
      catch (error) { if (error instanceof AppError && [403, 404, 409].includes(error.statusCode)) continue; throw error; }
      result.push({ id: definition.id, name: definition.name, active: definition.active, currentVersion: definition.currentVersion,
        version: { id: version.id, version: version.version, typeSchemaId: version.typeSchemaId, sourceVersionId: version.sourceVersionId, documentId: version.sourceVersion.documentId, filename: version.sourceVersion.filename, bindings: version.bindings },
        type: version.typeSchema.definition.name, usable: definition.active && version.typeSchema.definition.active && version.typeSchema.definition.currentVersion === version.typeSchema.version });
    }
    return result;
  }
  app.get("/api/dms/templates", { preHandler: [requireAuth] }, (request) => catalogue(request, false));
  app.get("/api/admin/dms/templates", { preHandler: [requireSystemAdmin] }, (request) => catalogue(request, true));
  app.get("/api/admin/dms/template-sources/:id", { preHandler: [requireSystemAdmin] }, async (request) => {
    const { id } = idParams.parse(request.params);
    const query = z.object({ version: z.string().uuid().optional() }).strict().parse(request.query);
    const access = await loadDocumentAccess(id, request.auth!.userId, "download", request);
    const versionId = query.version ?? access.document.currentVersionId; if (!versionId) throw notFound();
    const source = await sourceFile(versionId, request);
    if (source.version.documentId !== id) throw notFound();
    return { sourceVersionId: versionId, placeholders: inspectTemplate(source.bytes) };
  });
  async function save(request: FastifyRequest, id?: string) {
    const body = definitionInput.extend({ revision: z.number().int().min(1).optional() }).parse(request.body);
    const revision = id ? z.number().int().min(1).parse(body.revision) : undefined;
    const source = await sourceFile(body.sourceVersionId, request);
    const schema = await prisma.documentTypeSchema.findUnique({ where: { id: body.typeSchemaId }, include: { definition: true } });
    if (!schema || !schema.definition.active || schema.definition.currentVersion !== schema.version) throw new AppError(409, "DOCUMENT_TYPE_SCHEMA_CHANGED", "Güncel bir belge türü seçin.");
    const bindings = validateTemplateBindings(inspectTemplate(source.bytes), body.bindings, fieldDefinitionsSchema.parse(schema.fields));
    return prisma.$transaction(async (tx) => {
      if (!id) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('dms-template-catalogue', 0))`;
        if (await tx.documentTemplate.count() >= 100) throw new AppError(422, "TEMPLATE_CATALOGUE_LIMIT", "En fazla 100 şablon tanımı kullanılabilir. Mevcut bir şablonu yeni sürüm olarak düzenleyebilirsiniz.");
      }
      await tx.$queryRaw`SELECT "id" FROM "DocumentTypeDefinition" WHERE "id"=${schema.typeId}::uuid AND "currentVersion"=${schema.version} AND "active" FOR SHARE`;
      const currentType = await tx.documentTypeDefinition.findUniqueOrThrow({ where: { id: schema.typeId } });
      if (!currentType.active || currentType.currentVersion !== schema.version) throw new AppError(409, "DOCUMENT_TYPE_SCHEMA_CHANGED", "Belge türü değişti. Yenileyin.");
      let definition;
      if (id) {
        const updated = await tx.documentTemplate.updateMany({ where: { id, currentVersion: revision }, data: { name: body.name, active: body.active, currentVersion: { increment: 1 } } });
        if (!updated.count) throw new AppError(409, "DOCUMENT_TEMPLATE_CHANGED", "Şablon başka bir kullanıcı tarafından değişti.");
        definition = await tx.documentTemplate.findUniqueOrThrow({ where: { id } });
      } else definition = await tx.documentTemplate.create({ data: { name: body.name, active: body.active, createdById: request.auth!.userId } });
      const version = await tx.documentTemplateVersion.create({ data: { templateId: definition.id, version: definition.currentVersion, sourceVersionId: body.sourceVersionId, typeSchemaId: schema.id, bindings, createdById: request.auth!.userId } });
      await createActivityAudit(auditEntry(request, { action: id ? "DOCUMENT_TEMPLATE_REVISED" : "DOCUMENT_TEMPLATE_CREATED", objectType: "document_template", objectId: definition.id, objectName: definition.name, metadata: { versionId: version.id, sourceVersionId: source.version.id, typeSchemaId: schema.id } }), tx);
      return { ...definition, version };
    });
  }
  app.post("/api/admin/dms/templates", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request, reply) => reply.code(201).send(await save(request)));
  app.post("/api/admin/dms/templates/:id", { preHandler: [requireSystemAdmin, requireCsrf] }, (request) => save(request, idParams.parse(request.params).id));
  app.post("/api/admin/dms/templates/:id/state", { preHandler: [requireSystemAdmin, requireCsrf] }, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = z.object({ revision: z.number().int().min(1), active: z.boolean() }).strict().parse(request.body);
    await prisma.$transaction(async (tx) => {
      const updated = await tx.documentTemplate.updateMany({ where: { id, currentVersion: body.revision }, data: { active: body.active } });
      if (!updated.count) throw new AppError(409, "DOCUMENT_TEMPLATE_CHANGED", "Şablon değişti. Yenileyin.");
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_TEMPLATE_STATE_CHANGED", objectType: "document_template", objectId: id, metadata: { active: body.active } }), tx);
    });
    return { ok: true };
  });
  for (const action of ["preview", "generate"] as const) app.post(`/api/dms/templates/:id/${action}`, { ...uploadHooks, preHandler: [requireAuth, requireCsrf], bodyLimit: 128 * 1024, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, uploads.run(async (request, reply) => {
    const { id } = idParams.parse(request.params), body = generationInput.parse(request.body);
    const definition = await prisma.documentTemplate.findUnique({ where: { id }, include: { versions: { where: { id: body.templateVersionId }, include: { typeSchema: { include: { definition: true } } } } } });
    const version = definition?.versions[0];
    if (!definition || !version) throw notFound();
    const source = await sourceFile(version.sourceVersionId, request);
    if (!definition.active || definition.currentVersion !== version.version) throw new AppError(409, "DOCUMENT_TEMPLATE_CHANGED", "Şablon değişti veya kapatıldı. Yeniden seçin.");
    const space = await prisma.sharedSpace.findFirst({ where: { id: body.spaceId, deletedAt: null, provisioningStatus: "ACTIVE" } });
    if (!space) throw notFound();
    const subject = await subjectForSpace(request.auth!.userId, space);
    if (!findGrant(subject, spaceCreateContext(space, subject, request.auth!.userId), "document.create")) throw forbidden();
    if (space.closedAt) throw new AppError(409, "SPACE_CLOSED", "Ortak alan kapalıdır.");
    let metadata = await resolveErpCompanyMetadata(config, request.auth!.userId, parseDocumentMetadata(body.metadata));
    if (metadata.type !== version.typeSchema.definition.name || (metadata.typeSchemaId && metadata.typeSchemaId !== version.typeSchemaId)) throw new AppError(400, "TEMPLATE_TYPE_MISMATCH", "Belge türü şablonla eşleşmiyor.");
    metadata.typeSchemaId = version.typeSchemaId;
    metadata = (await resolveDocumentMetadata(metadata)).metadata;
    const bindings = validateTemplateBindings(inspectTemplate(source.bytes), templateBindingsSchema.parse(version.bindings), fieldDefinitionsSchema.parse(version.typeSchema.fields));
    const render = (values: typeof metadata) => validateDocumentFile(`${values.title}.docx`, renderTemplate(source.bytes, bindings, values), config.DMS_MAX_DOCUMENT_BYTES);
    if (action === "preview") {
      const file = render({ ...metadata, number: metadata.number || "[Kayıt sırasında atanacak]" });
      const text = await mammoth.extractRawText({ buffer: file.bytes });
      return { text: text.value, filename: file.filename, content: file.bytes.toString("base64") };
    }
    // Request identity remains stable across fresh ERP capture timestamps and provider master-data changes.
    const fingerprint = storageCommitFingerprint({ templateVersionId: version.id, spaceId: space.id, metadata: { ...parseDocumentMetadata(body.metadata), typeSchemaId: version.typeSchemaId } });
    const result = await createDocument(storage, { request, userId: request.auth!.userId, space, file: render(metadata), metadata, documentId: body.requestId, scanner,
      generation: { templateVersionId: version.id, fingerprint, render } });
    return reply.code(result.replayed ? 200 : 201).send(result);
  }));
}
