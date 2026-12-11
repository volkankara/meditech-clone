import { Readable } from "node:stream";
import type { MultipartFile, MultipartValue } from "@fastify/multipart";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { assigneeCandidates } from "../access/assignees.js";
import { assignablePermissionKeys, confidentialityLabels, confidentialityLevels, confidentialityRank, isPermissionKey, type PermissionKey } from "../access/catalog.js";
import { assertDocumentVersionAccess, documentContext, loadDocumentAccess, type DocumentAccess } from "../access/guard.js";
import { canSee, findGrant } from "../access/policy.js";
import { describeGrant, legacyGrants, loadSubject, subjectForSpace } from "../access/subject.js";
import { applyWorkflowTransition, assignDocument, workflowView, type WorkflowTransitionAction } from "../access/workflow.js";
import type { AppConfig } from "../config.js";
import { metadataAuditDiff, parseDocumentMetadata, metadataFromDocument, validateExtractedPages } from "../dms/domain.js";
import { documentTypeCatalogue } from "../services/document-types.js";
import { attachFindingPhoto, requireFindingPhotoWriter, requirePhotoMime } from "../services/audit-photos.js";
import { documentCodeCatalogue } from "../services/document-codes.js";
import { documentAccept, previewableMimeTypes, validateDocumentFile, type ValidatedDocumentFile } from "../dms/files.js";
import { gmailConfigured } from "../dms/gmail.js";
import { assertScannedVersion, MalwareScanner } from "../dms/malware.js";
import { suggestDocumentMetadata } from "../dms/metadata-extraction.js";
import { DocumentStorage } from "../dms/storage.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { permissionNames } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { auditedActorVisibilityWhere, createActivityAudit, writeAudit } from "../services/audit.js";
import { requireAuth, requireCsrf, resolveSession } from "../services/auth.js";
import { prepareDocumentManifest } from "../services/document-manifest.js";
import { manifestLimits, removeOrphanedManifests } from "../dms/manifest-file.js";
import {
  addComment,
  addGrant,
  appendVersion,
  auditEntry,
  createDocument,
  deleteDraft,
  documentStats,
  listComments,
  listDocuments,
  listGrants,
  pendingJobs,
  recordProcessing,
  requireMountPoint,
  reviseDocument,
  revokeGrant,
  serializeVersion,
  spaceCreateContext,
} from "../services/documents.js";
import { classifyAndRoute, gmailConfigFrom, type RoutingResult } from "../services/intake.js";
import { transferDocument, transferTargets } from "../services/transfer.js";
import { getEffectiveSystemSettings } from "../services/settings.js";
import { documentListQuery } from "../dms/search-query.js";
import { queueQuery } from "../dms/queue-query.js";
import { documentUploadAdmission } from "../dms/upload-admission.js";
import { externalServicePolicy } from "../dms/external-services.js";
import { assertNoActiveStorageOperation } from "../services/storage-operations.js";
import { extractInChild } from "../services/document-worker.js";
import { resolveErpCompanyMetadata } from "../services/erp-companies.js";

const documentParams = z.object({ id: z.string().uuid() });
const grantParams = z.object({ id: z.string().uuid(), grantId: z.string().uuid() });
const versionQuery = z.object({ version: z.string().uuid().optional() });
const fileQuery = z.object({ version: z.string().uuid().optional(), disposition: z.enum(["attachment", "inline"]).default("attachment") });
const createFields = z.object({ spaceId: z.string().uuid(), metadata: z.string().min(2).max(20_000), uploadId: z.string().uuid().optional(),
  auditFindingId: z.uuid().optional() }).refine(input => !input.auditFindingId || input.uploadId,
  { path: ["uploadId"], message: "Bulgu fotoğrafı için yükleme kimliği gerekiyor." });
const versionFields = z.object({ revision: z.coerce.number().int().min(1) });
const processingSchema = z.object({
  versionId: z.string().uuid(),
  pages: z.array(z.unknown()).optional(),
  processor: z.string().max(100).optional(),
  error: z.string().max(300).optional(),
}).strict();
const suggestionSchema = z.object({ filename: z.string().trim().max(255).default(""), pages: z.array(z.unknown()).min(1).max(10) }).strict();
const metadataSchema = z.object({ revision: z.number().int().min(1), metadata: z.unknown() }).strict();
const rollbackSchema = z.object({ revision: z.number().int().min(1), versionId: z.string().uuid() }).strict();
const transitionSchema = z.object({ revision: z.number().int().min(1), reason: z.string().trim().max(1000).default(""), targetUserId: z.string().uuid().optional() }).strict();
const transferSchema = z.object({ revision: z.number().int().min(1), targetSpaceId: z.string().uuid(), reason: z.string().trim().max(1000).default("") }).strict();
const decisionSchema = z.object({ revision: z.number().int().min(1), action: z.enum(["approve", "reject"]), reason: z.string().trim().max(1000).default("") }).strict();
const assignSchema = z.object({ revision: z.number().int().min(1), userId: z.string().uuid(), note: z.string().trim().max(1000).default("") }).strict();
const deleteSchema = z.object({ revision: z.coerce.number().int().min(1) });
const commentSchema = z.object({ body: z.string().trim().min(1).max(4000), kind: z.enum(["NOTE", "OPINION"]).default("NOTE") }).strict();
const grantSchema = z.object({
  userId: z.string().uuid(),
  permissions: z.array(z.string()).min(1).max(30),
  clearance: z.number().int().min(1).max(5).default(3),
  expiresAt: z.coerce.date().optional(),
  reason: z.string().trim().max(500).default(""),
}).strict();
const holdSchema = z.object({ revision: z.number().int().min(1), hold: z.boolean() }).strict();

type MultipartBody = Record<string, MultipartFile | MultipartValue | Array<MultipartFile | MultipartValue>>;

function isFilePart(part: MultipartFile | MultipartValue): part is MultipartFile {
  return part.type === "file";
}

/** attachFieldsToBody ile ayrıştırılmış çok parçalı gövdeyi alan/dosya olarak ayırır. */
async function readMultipart(request: FastifyRequest): Promise<{ fields: Record<string, string>; file: { filename: string; buffer: Buffer } | null }> {
  if (!request.isMultipart() || !request.body || typeof request.body !== "object") {
    throw new AppError(400, "MULTIPART_REQUIRED", "Belge yüklemesi çok parçalı form olarak gönderilmelidir.");
  }
  const fields: Record<string, string> = {};
  let file: { filename: string; buffer: Buffer } | null = null;
  for (const [name, entry] of Object.entries(request.body as MultipartBody)) {
    const part = Array.isArray(entry) ? entry[0] : entry;
    if (!part) continue;
    if (isFilePart(part)) {
      if (name === "file" && !file) file = { filename: part.filename, buffer: await part.toBuffer() };
      continue;
    }
    if (typeof part.value === "string") fields[name] = part.value;
  }
  return { fields, file };
}

function requireFile(file: { filename: string; buffer: Buffer } | null, config: AppConfig): ValidatedDocumentFile {
  if (!file) throw new AppError(400, "DOCUMENT_FILE_EMPTY", "Bir dosya seçin.");
  return validateDocumentFile(file.filename, file.buffer, config.DMS_MAX_DOCUMENT_BYTES);
}

function parseJsonField(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new AppError(400, "DOCUMENT_METADATA_INVALID", "Belge bilgileri okunamadı.");
  }
}

/** Belge detayı ve işlem yanıtlarındaki yetki özeti: arayüz düğmeleri yalnız buradaki `actions` listesine bağlanır. */
async function accessSummary(access: DocumentAccess, separationOfDuties: boolean) {
  const workflow = await workflowView(access);
  const unitPath = access.context.unitPath;
  return {
    actions: access.actions,
    flowPreview: Boolean(access.subject.flowGrant),
    permissions: access.permissions,
    isOwner: access.isOwner,
    governed: access.context.governed,
    unitId: access.context.unitId,
    separationOfDuties: separationOfDuties && access.context.governed,
    isCreator: access.document.createdById === access.subject.userId,
    roles: access.subject.roles
      .filter((role) => role.unitId === null || unitPath.includes(role.unitId))
      .map((role) => ({ roleKey: role.roleKey, roleName: role.roleName, unitName: role.unitName, clearance: role.clearance, viaDelegation: role.viaDelegation ? { fromDisplayName: role.viaDelegation.fromDisplayName, endsAt: role.viaDelegation.endsAt } : null })),
    workflow,
  };
}

export async function documentRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  const storage = new DocumentStorage(nextcloud);
  const malwareScanner = new MalwareScanner(config);
  const uploads = documentUploadAdmission(app, config);
  const uploadHooks = { onRequest: [requireAuth, requireCsrf, uploads.onRequest], onError: uploads.onError, onSend: uploads.onSend };
  const orphans = await removeOrphanedManifests();
  if (orphans) app.log.info({ removed: orphans }, "orphaned private manifest files removed");
  const separationOfDuties = async () => (await getEffectiveSystemSettings(config)).separationOfDuties;
  const exports = new Set<{ userId: string; abort: () => void; done: Promise<void> }>();
  app.addHook("preClose", async () => { for (const task of exports) task.abort(); await Promise.all([...exports].map((task) => task.done)); });

  app.get("/api/dms/settings", { preHandler: [requireAuth] }, async (request) => {
    const typeDefinitions = await documentTypeCatalogue();
    const codeDefinitions = await documentCodeCatalogue();
    const settings = await getEffectiveSystemSettings(config);
    const policy = externalServicePolicy(config, settings.aiClassification);
    return {
      maxDocumentBytes: config.DMS_MAX_DOCUMENT_BYTES,
      readingFlowsEnabled: Boolean(config.MEDITECH_PORTAL_URL && config.ERP_AUTH_ENABLED && (await prisma.user.findUnique({where:{id:request.auth!.userId},select:{erpTenantId:true}}))?.erpTenantId),
      serverProcessing: config.DMS_SERVER_PROCESSING_ENABLED,
      documentTypes: typeDefinitions.map((type) => type.name),
      typeDefinitions,
      codeDefinitions,
      canManageDocumentTypes: request.auth!.role === "SYSTEM_ADMIN",
      accept: documentAccept,
      contractReviewEnabled: policy.contractReview.enabled,
      contractReviewConfigured: policy.contractReview.configured,
      contractUserKeyAllowed: policy.contractReview.userKeyAllowed,
      contractModel: config.OPENAI_CONTRACT_MODEL,
      gmailIntakeSpaceId: gmailConfigured(gmailConfigFrom(config)) ? config.GMAIL_INTAKE_SPACE_ID ?? null : null,
      gmailIntakeEnabled: policy.gmail.enabled,
      confidentialityLevels: confidentialityLevels.map((value) => ({ value, label: confidentialityLabels[value], rank: confidentialityRank[value] })),
      separationOfDuties: await separationOfDuties(),
      aiClassification: { ...policy.aiClassification, model: config.OPENAI_CLASSIFICATION_MODEL },
    };
  });

  app.get("/api/dms/documents", { preHandler: [requireAuth] }, async (request) => {
    const query = documentListQuery.parse(request.query);
    return listDocuments(request.auth!.userId, query, config);
  });

  app.get("/api/dms/stats", { preHandler: [requireAuth] }, async (request) => documentStats(request.auth!.userId));

  app.get("/api/dms/jobs", { preHandler: [requireAuth] }, async (request) => {
    const query = queueQuery.parse(request.query);
    const result = await pendingJobs(request.auth!.userId, query, config);
    // Preserve the legacy array response; new clients explicitly request the paginated envelope.
    return query.paged ? result : result.jobs;
  });

  app.post("/api/dms/documents/:id/reprocess", { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = z.object({ versionId: z.string().uuid() }).strict().parse(request.body);
    const access = await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    if (!access.permissions.includes("document.edit")) throw forbidden();
    if (access.context.closedSpace) throw new AppError(409, "SPACE_CLOSED", "Kapalı alanda yeniden işleme yapılamaz.");
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "DocumentJob" WHERE "versionId" = ${body.versionId}::uuid FOR UPDATE`;
      const versions = await tx.$queryRaw<Array<{ id: string; malwareScan: string; scanEngine: string }>>`
        SELECT "id", "malwareScan", "scanEngine" FROM "DocumentVersion" WHERE "id" = ${body.versionId}::uuid AND "documentId" = ${id}::uuid FOR UPDATE
      `;
      const version = versions[0];
      if (!version) throw notFound("Sürüm bulunamadı.");
      if (version.malwareScan === "INFECTED") throw new AppError(423, "DOCUMENT_INFECTED", "Zararlı bulunan dosya yeniden işlenemez.");
      const job = await tx.documentJob.findUnique({ where: { versionId: version.id } });
      if (job?.status === "PROCESSING" && job.leaseUntil && job.leaseUntil > new Date()) throw new AppError(409, "DOCUMENT_PROCESSING_ACTIVE", "Belge işleme sürüyor.");
      if (job?.status === "READY" && version.malwareScan === "CLEAN" && (config.NODE_ENV !== "production" || version.scanEngine === "clamav-clamd")) return { queued: false, alreadyProcessed: true };
      await tx.documentJob.upsert({
        where: { versionId: version.id }, create: { versionId: version.id },
        update: { status: "QUEUED", attempts: 0, leaseToken: null, leaseUntil: null, nextAttemptAt: new Date(), deadLetterAt: null, error: "" },
      });
      await tx.documentVersion.update({ where: { id: version.id }, data: { processing: "QUEUED", error: "" } });
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_REPROCESS_QUEUED", objectId: id, spaceId: access.space.id, metadata: { versionId: version.id } }), tx);
      return { queued: true, alreadyProcessed: false };
    });
  });

  app.get("/api/dms/export", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (request, reply) => {
    const userId = request.auth!.userId;
    if (exports.size >= manifestLimits.concurrency || [...exports].some((task) => task.userId === userId)) throw new AppError(429, "DOCUMENT_EXPORT_BUSY", "Bir envanter aktarımı zaten devam ediyor. Tamamlanınca yeniden deneyin.");
    const controller = new AbortController();
    let manifest: Awaited<ReturnType<typeof prepareDocumentManifest>> | undefined;
    let stream: ReturnType<NonNullable<typeof manifest>["stream"]> | undefined;
    let complete!: () => void;
    const task = { userId, abort: () => { controller.abort(); stream?.destroy(); }, done: new Promise<void>((resolve) => { complete = resolve; }) };
    exports.add(task);
    const expiry = setTimeout(task.abort, manifestLimits.lifetimeMs); expiry.unref();
    let cleanup: Promise<void> | undefined;
    const release = () => cleanup ??= (async () => {
      try { await manifest?.dispose(); }
      catch { request.log.error({ requestId: request.id, code: "DOCUMENT_EXPORT_CLEANUP_FAILED" }, "manifest cleanup failed"); }
      finally { clearTimeout(expiry); exports.delete(task); complete(); request.raw.off("aborted", task.abort); reply.raw.off("close", task.abort); }
    })();
    request.raw.once("aborted", task.abort); reply.raw.once("close", task.abort);
    try {
      manifest = await prepareDocumentManifest(userId, controller.signal);
      request.auth = await resolveSession(request, config); await requireAuth(request);
      await manifest.validateVisibility();
      await writeAudit(request, { action: "DOCUMENT_MANIFEST_EXPORTED", objectType: "document", objectName: "Belge envanteri PDF", metadata: { phase: "PREPARED", format: "pdf", documents: manifest.documents, spaces: manifest.spaces, bytes: manifest.bytes, exportedAt: manifest.exportedAt } });
      if (controller.signal.aborted) throw new AppError(499, "DOCUMENT_EXPORT_CANCELLED", "Envanter isteği iptal edildi.");
      stream = manifest.stream();
      stream.once("close", () => { void release(); });
      reply.header("Content-Type", "application/pdf");
      reply.header("Content-Length", manifest.bytes);
      reply.header("Content-Disposition", `attachment; filename="buray-belge-envanteri-${manifest.exportedAt.slice(0, 10)}.pdf"`);
      return reply.send(stream);
    } catch (error) { task.abort(); await release(); throw error; }
  });

  /** Belge oluşturulabilecek alanlar: eski yükleme biti ya da birim rolü (document.create) olan aktif alanlar. */
  app.get("/api/dms/upload-targets", { preHandler: [requireAuth] }, async (request) => {
    const userId = request.auth!.userId;
    const subject = await loadSubject(userId);
    const unitIds = subject.unitIds.filter((id): id is string => id !== null);
    const spaces = await prisma.sharedSpace.findMany({
      where: {
        deletedAt: null,
        provisioningStatus: "ACTIVE",
        closedAt: null,
        OR: [
          { ownerId: userId },
          { members: { some: { userId } } },
          ...(subject.organizationWide ? [{ unitId: { not: null } }] : unitIds.length ? [{ unitId: { in: unitIds } }] : []),
        ],
      },
      include: { members: { where: { userId }, select: { permissions: true } } },
      orderBy: { name: "asc" },
    });
    const targets = [];
    for (const space of spaces) {
      const spaceSubject = { ...subject, grants: [...subject.grants, ...legacyGrants(userId, [{ id: space.id, ownerId: space.ownerId, visibility: space.visibility, memberPermissions: space.members[0]?.permissions ?? null }])] };
      if (findGrant(spaceSubject, spaceCreateContext(space, subject, userId), "document.create")) {
        targets.push({ id: space.id, name: space.name, kind: space.kind, department: space.department });
      }
    }
    return targets;
  });

  /** Aktif kullanıcı dizini: havale, görev atama ve belge erişimi seçicileri için (ad, kullanıcı adı). */
  app.get("/api/dms/users", { preHandler: [requireAuth] }, async () => {
    return prisma.user.findMany({ where: { status: "ACTIVE" }, orderBy: { displayName: "asc" }, select: { id: true, username: true, displayName: true } });
  });

  app.post("/api/dms/documents", { ...uploadHooks, preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: config.RATE_LIMIT_DOCUMENT_UPLOAD_MAX, timeWindow: "1 hour" } } }, uploads.run(async (request, reply) => {
    const auth = request.auth!;
    const { fields, file } = await readMultipart(request);
    const body = createFields.parse({ spaceId: fields.spaceId, metadata: fields.metadata, uploadId: fields.uploadId || undefined, auditFindingId: fields.auditFindingId });
    const space = await prisma.sharedSpace.findFirst({ where: { id: body.spaceId, deletedAt: null, provisioningStatus: "ACTIVE" } });
    if (!space) throw notFound("Ortak alan bulunamadı.");
    const subject = await subjectForSpace(auth.userId, space);
    const grant = findGrant(subject, spaceCreateContext(space, subject, auth.userId), "document.create");
    if (!grant) throw space.ownerId === auth.userId || subject.memberPermissions !== null || subject.roles.length ? forbidden("Bu alanda belge oluşturma yetkiniz yok.") : notFound("Ortak alan bulunamadı.");
    if (space.closedAt) throw new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır. Belge işlemleri yeniden açılana kadar kullanılamaz.");
    requireMountPoint(space);
    const metadata = await resolveErpCompanyMetadata(config, auth.userId, parseDocumentMetadata(parseJsonField(body.metadata)));
    const validated = requireFile(file, config);
    const findingId = body.auditFindingId;
    if (findingId) {
      requirePhotoMime(validated.mime);
      await requireFindingPhotoWriter(prisma, findingId, space.id, auth.userId);
    }
    const result = await createDocument(storage, { request, userId: auth.userId, space, file: validated, metadata, documentId: body.uploadId,
      source: "UPLOAD", actorRole: describeGrant(grant), scanner: malwareScanner,
      linkVersion: findingId ? (tx, versionId) => attachFindingPhoto(tx, request, findingId, space.id, versionId) : undefined });
    reply.code(result.replayed ? 200 : 201);
    return findingId ? { id: result.id, versionId: result.versionId, replayed: result.replayed } : result;
  }));

  app.get("/api/dms/documents/:id", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const access = await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    const canHistory = access.permissions.includes("document.view_history");
    const [versions, decisions, intake, reviewCount, comments, grants, assignee, sod] = await Promise.all([
      prisma.documentVersion.findMany({ where: { documentId: id, ...(!canHistory ? { id: access.document.currentVersionId ?? "00000000-0000-0000-0000-000000000000" } : {}) }, orderBy: { sequence: "desc" }, include: { typeSchema: true, codeSchema: true, createdBy: { select: { id: true, displayName: true } } } }),
      canHistory ? prisma.documentDecision.findMany({ where: { documentId: id }, orderBy: { createdAt: "desc" }, include: { actor: { select: { id: true, displayName: true } } } }) : Promise.resolve([]),
      prisma.intakeRecord.findUnique({ where: { documentId: id }, include: { targetSpace: { select: { id: true, name: true } } } }),
      prisma.contractReview.count({ where: { documentId: id } }),
      listComments(id),
      access.permissions.includes("document.manage_access") ? listGrants(id) : Promise.resolve([]),
      access.document.assigneeId ? prisma.user.findUnique({ where: { id: access.document.assigneeId }, select: { id: true, displayName: true } }) : Promise.resolve(null),
      separationOfDuties(),
    ]);
    const targetIds = [...new Set(decisions.map((decision) => decision.targetUserId).filter((value): value is string => Boolean(value)))];
    const targets = targetIds.length ? await prisma.user.findMany({ where: { id: { in: targetIds } }, select: { id: true, displayName: true } }) : [];
    const targetNames = new Map(targets.map((user) => [user.id, user.displayName]));
    const { currentVersion, ...document } = access.document;
    return {
      document: { ...document, typeSchema: document.typeSchemaId ? await prisma.documentTypeSchema.findUnique({ where: { id: document.typeSchemaId } }) : null, codeSchema: document.codeSchemaId ? await prisma.documentCodeSchema.findUnique({ where: { id: document.codeSchemaId } }) : null },
      currentVersion: currentVersion ? serializeVersion(currentVersion) : null,
      versions: versions.map((version) => serializeVersion(version)),
      decisions: decisions.map((decision) => ({ ...decision, targetUser: decision.targetUserId ? { id: decision.targetUserId, displayName: targetNames.get(decision.targetUserId) ?? "—" } : null })),
      comments,
      grants: grants.map((grant) => ({ ...grant, permissions: Array.isArray(grant.permissions) ? grant.permissions : [] })),
      assignee,
      intake,
      reviewCount,
      permissions: permissionNames(access.legacyPermissions),
      isOwner: access.isOwner,
      space: { id: access.space.id, name: access.space.name, kind: access.space.kind, closedAt: access.space.closedAt, department: access.space.department },
      access: await accessSummary(access, sod),
    };
  });

  app.get("/api/dms/documents/:id/access", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const access = await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    return accessSummary(access, await separationOfDuties());
  });

  app.get("/api/dms/documents/:id/activity", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    await loadDocumentAccess(id, request.auth!.userId, "view_history", request);
    return prisma.activityLog.findMany({
      where: { AND: [auditedActorVisibilityWhere()], objectType: "document", objectId: id },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { user: { select: { id: true, displayName: true } } },
    });
  });

  app.get("/api/dms/documents/:id/pages", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const { version } = versionQuery.parse(request.query);
    const access = await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    const versionId = version ?? access.document.currentVersionId;
    if (!versionId) return [];
    const record = await prisma.documentVersion.findFirst({ where: { id: versionId, documentId: id }, select: { id: true, malwareScan: true, scanEngine: true } });
    if (!record) throw notFound("Sürüm bulunamadı.");
    assertDocumentVersionAccess(access, record.id, request);
    assertScannedVersion(record, config);
    return prisma.documentPage.findMany({ where: { versionId }, orderBy: { number: "asc" }, select: { number: true, text: true, confidence: true } });
  });

  // Yükleme öncesi belge bilgisi önerisi: istemci ilk sayfaların metnini gönderir; içerik kaydedilmez, yalnız
  // kural tabanlı öneri döner. Aynı kurallar kayıtlı belgeler için aşağıdaki GET ucunda kullanılır.
  app.post("/api/dms/suggestions", { preHandler: [requireAuth, requireCsrf], bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: 300, timeWindow: "1 hour" } } }, async (request) => {
    if (config.DMS_SERVER_PROCESSING_ENABLED) throw new AppError(409, "SERVER_PROCESSING_REQUIRED", "Öneriler yalnız güvenlik taraması tamamlanan kayıtlı belgelerden alınabilir.");
    const body = suggestionSchema.parse(request.body);
    const pages = validateExtractedPages(body.pages);
    return suggestDocumentMetadata({ filename: body.filename, text: pages.map((page) => page.text).join("\n") });
  });

  // Same-form preflight: no persistent document or number is created.
  app.post("/api/dms/inspect-file", { ...uploadHooks, preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, uploads.run(async (request, reply) => {
    const { fields, file } = await readMultipart(request);
    const spaceId = z.string().uuid().parse(fields.spaceId);
    const space = await prisma.sharedSpace.findFirst({ where: { id: spaceId, deletedAt: null, provisioningStatus: "ACTIVE", closedAt: null } });
    if (!space) throw notFound();
    const subject = await subjectForSpace(request.auth!.userId, space);
    if (!findGrant(subject, spaceCreateContext(space, subject, request.auth!.userId), "document.create")) throw forbidden();
    const validated = requireFile(file, config);
    await malwareScanner.assertClean(validated.bytes);
    const controller = new AbortController();
    const abort = () => controller.abort(); reply.raw.once("close", abort);
    try {
      const result = await extractInChild(validated.bytes, validated.mime, { ...config, DMS_PROCESSING_TIMEOUT_MS: Math.min(config.DMS_PROCESSING_TIMEOUT_MS, 60_000) }, controller.signal);
      const pages = validateExtractedPages(result.pages);
      return suggestDocumentMetadata({ filename: validated.filename, text: pages.slice(0, 10).map((page) => page.text).join("\n").slice(0, 100_000) });
    } catch {
      throw new AppError(422, "DOCUMENT_INSPECTION_FAILED", "Belge içeriği okunamadı. Bilgileri elle girerek yüklemeye devam edebilirsiniz.");
    } finally { reply.raw.off("close", abort); }
  }));

  app.get("/api/dms/documents/:id/suggestions", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const access = await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    const version = access.document.currentVersion;
    if (version) assertScannedVersion(version, config);
    const pages = version ? await prisma.documentPage.findMany({ where: { versionId: version.id }, orderBy: { number: "asc" }, take: 10, select: { text: true } }) : [];
    const suggestions = suggestDocumentMetadata({ filename: version?.filename ?? "", text: pages.map((page) => page.text).join("\n") });
    return { ...suggestions, type: suggestions.fields.type ?? "Diğer", number: suggestions.fields.number ?? "" };
  });

  app.get("/api/dms/documents/:id/file", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const query = fileQuery.parse(request.query);
    const access = await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    const canDownload=access.permissions.includes("document.download");
    if (!canDownload && !(access.subject.flowGrant && query.disposition==="inline")) throw forbidden("Bu belgeyi indirme yetkiniz yok.");
    const versionId = query.version ?? access.document.currentVersionId;
    const version = versionId ? await prisma.documentVersion.findFirst({ where: { id: versionId, documentId: id } }) : null;
    if (!version) throw notFound("Sürüm bulunamadı.");
    assertDocumentVersionAccess(access, version.id, request);
    if(!canDownload && (version.id!==access.document.currentVersionId || !previewableMimeTypes.has(version.mime)))throw forbidden("Bu dosya için satır içi önizleme kullanılamıyor.");
    assertScannedVersion(version, config);
    await prisma.$transaction((tx) => assertNoActiveStorageOperation(tx, id));
    const response = await storage.get(requireMountPoint(access.space), version.storagePath);
    const disposition = query.disposition === "inline" && previewableMimeTypes.has(version.mime) ? "inline" : "attachment";
    reply.header("Content-Type", version.mime);
    reply.header("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(version.filename)}`);
    reply.header("Content-Length", version.size.toString());
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    await writeAudit(request, { spaceId: access.document.spaceId, action: disposition === "inline" ? "DOCUMENT_FILE_PREVIEWED" : "DOCUMENT_FILE_DOWNLOADED", objectType: "document", objectId: id, objectName: access.document.title, metadata: { versionId: version.id, sequence: version.sequence, filename: version.filename }, actorRole: describeGrant(access.grant), documentVersion: version.sequence });
    if (!response.body) return reply.code(204).send();
    return reply.send(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream));
  });

  app.post("/api/dms/documents/:id/processing", { preHandler: [requireAuth, requireCsrf], bodyLimit: 12 * 1024 * 1024 }, async (request) => {
    if (config.DMS_SERVER_PROCESSING_ENABLED) throw new AppError(409, "SERVER_PROCESSING_REQUIRED", "Belge işleme sunucu kuyruğu tarafından yürütülür.");
    const { id } = documentParams.parse(request.params);
    const body = processingSchema.parse(request.body);
    const auth = request.auth!;
    const access = await loadDocumentAccess(id, auth.userId, undefined, request);
    // Metin çıkarımı içerik değiştirmez; düzenleme izni yeterlidir, belge durumu kilidi uygulanmaz.
    if (!access.permissions.includes("document.edit")) throw forbidden();
    if (access.context.closedSpace) throw new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır. Belge işlemleri yeniden açılana kadar kullanılamaz.");
    const version = await prisma.documentVersion.findFirst({ where: { id: body.versionId, documentId: id } });
    if (!version) throw notFound("Sürüm bulunamadı.");
    assertScannedVersion(version, config);
    if (body.error) {
      const result = await recordProcessing(request, auth.userId, access, version, { error: body.error });
      return { ok: true, ...result, routing: null };
    }
    const pages = validateExtractedPages(body.pages);
    const result = await recordProcessing(request, auth.userId, access, version, { pages, processor: body.processor || "browser" });
    let routing: RoutingResult | null = null;
    if (access.space.kind === "INTAKE" && version.id === access.document.currentVersionId) {
      try {
        routing = await classifyAndRoute(storage, config, request, auth.userId, id);
      } catch (error) {
        request.log.warn({ err: error, documentId: id }, "intake routing failed after processing");
        routing = { status: "needs_review", reason: "Yönlendirme tamamlanamadı; belge kabul alanında kontrol edin." };
      }
    }
    return { ok: true, ...result, routing };
  });

  app.post("/api/dms/documents/:id/versions", { ...uploadHooks, preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: config.RATE_LIMIT_DOCUMENT_UPLOAD_MAX, timeWindow: "1 hour" } } }, uploads.run(async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const auth = request.auth!;
    const { fields, file } = await readMultipart(request);
    const body = versionFields.parse({ revision: fields.revision });
    const access = await loadDocumentAccess(id, auth.userId, "edit", request);
    const validated = requireFile(file, config);
    const result = await appendVersion(storage, {
      request,
      userId: auth.userId,
      document: access.document,
      space: access.space,
      expectedRevision: body.revision,
      content: { kind: "file", file: validated },
      scanner: malwareScanner,
      metadata: metadataFromDocument(access.document),
      governed: access.context.governed,
      audit: { action: "DOCUMENT_VERSION_ADDED", metadata: { filename: validated.filename, size: validated.size, sha256: validated.sha256 }, actorRole: describeGrant(access.grant), onBehalfOfUserId: access.grant?.onBehalfOf?.userId ?? null },
    });
    reply.code(201);
    return { id, ...result };
  }));

  app.post("/api/dms/documents/:id/metadata", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = metadataSchema.parse(request.body);
    const auth = request.auth!;
    const access = await loadDocumentAccess(id, auth.userId, "edit", request);
    if (!access.document.currentVersion) throw new AppError(409, "DOCUMENT_VERSION_MISSING", "Belgenin güncel sürümü bulunamadı.");
    const metadata = await resolveErpCompanyMetadata(config, auth.userId, parseDocumentMetadata(body.metadata), metadataFromDocument(access.document));
    const previousMetadata = metadataFromDocument(access.document);
    const effectiveMetadata = { ...metadata, number: metadata.number || access.document.number };
    const result = await appendVersion(storage, {
      request,
      userId: auth.userId,
      document: access.document,
      space: access.space,
      expectedRevision: body.revision,
      content: { kind: "copy", source: access.document.currentVersion },
      metadata,
      governed: access.context.governed,
      audit: { action: "DOCUMENT_METADATA_UPDATED", metadata: { changes: metadataAuditDiff(previousMetadata, effectiveMetadata) }, actorRole: describeGrant(access.grant), onBehalfOfUserId: access.grant?.onBehalfOf?.userId ?? null },
    });
    return reply.code(201).send({ id, ...result });
  });

  app.post("/api/dms/documents/:id/rollback", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = rollbackSchema.parse(request.body);
    const auth = request.auth!;
    const access = await loadDocumentAccess(id, auth.userId, "edit", request);
    const source = await prisma.documentVersion.findFirst({ where: { id: body.versionId, documentId: id } });
    if (!source) throw notFound("Sürüm bulunamadı.");
    const metadata = parseDocumentMetadata({ ...(source.metadata as Record<string, unknown>), typeSchemaId: source.typeSchemaId, dynamicMetadata: (source.metadata as Record<string, unknown>).dynamicMetadata ?? {} });
    const result = await appendVersion(storage, {
      request,
      userId: auth.userId,
      document: access.document,
      space: access.space,
      expectedRevision: body.revision,
      content: { kind: "copy", source },
      metadata,
      governed: access.context.governed,
      audit: { action: "DOCUMENT_ROLLED_BACK", metadata: { sourceVersionId: source.id, sourceSequence: source.sequence }, actorRole: describeGrant(access.grant), onBehalfOfUserId: access.grant?.onBehalfOf?.userId ?? null },
    });
    return reply.code(201).send({ id, ...result });
  });

  /** Revizyon: onaylı belgeden yeni sürüm açar; onaylı sürüm değiştirilmez, akış yeniden başlar. */
  app.post("/api/dms/documents/:id/revise", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = transitionSchema.parse(request.body);
    const access = await loadDocumentAccess(id, request.auth!.userId, "revise", request);
    const result = await reviseDocument(storage, request, access, body.revision, body.reason);
    return reply.code(201).send({ id, ...result });
  });

  // İş akışı geçişleri: her rota tek bir işleme bağlıdır; izin, durum ve alan kilidi guard katmanında denetlenir.
  const transitionRoutes: Array<[string, WorkflowTransitionAction]> = [
    ["submit", "submit"], ["forward", "forward"], ["control", "control"], ["return", "return"], ["cancel", "cancel"], ["archive", "archive"], ["restore", "restore"],
  ];
  for (const [route, action] of transitionRoutes) {
    app.post(`/api/dms/documents/:id/${route}`, { preHandler: [requireAuth, requireCsrf] }, async (request) => {
      const { id } = documentParams.parse(request.params);
      const body = transitionSchema.parse(request.body);
      const access = await loadDocumentAccess(id, request.auth!.userId, action, request);
      const result = await applyWorkflowTransition({ request, access, action, expectedRevision: body.revision, reason: body.reason, targetUserId: body.targetUserId ?? null, separationOfDuties: await separationOfDuties() });
      return { ok: true, ...result };
    });
  }

  app.post("/api/dms/documents/:id/decision", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = decisionSchema.parse(request.body);
    const access = await loadDocumentAccess(id, request.auth!.userId, body.action === "approve" ? "approve" : "reject", request);
    const result = await applyWorkflowTransition({ request, access, action: body.action === "approve" ? "approve" : "reject", expectedRevision: body.revision, reason: body.reason, separationOfDuties: await separationOfDuties() });
    return { ok: true, ...result };
  });

  /** Departmanlar arası yönlendirme hedefleri: birime bağlı diğer departman alanları (document.transfer gerekir). */
  app.get("/api/dms/documents/:id/transfer-targets", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const access = await loadDocumentAccess(id, request.auth!.userId, "transfer", request);
    return transferTargets(access);
  });

  /** Departmana yönlendirme: belge gerekçesiyle başka departmanın alanına taşınır; akış hedef departmanda taslak olarak yeniden başlar. */
  app.post("/api/dms/documents/:id/transfer", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = transferSchema.parse(request.body);
    const access = await loadDocumentAccess(id, request.auth!.userId, "transfer", request);
    const result = await transferDocument(storage, request, access, body);
    return { ok: true, ...result };
  });

  /** Görev atama / havale: belge belirli bir kişiye bağlanır; hedef kullanıcı belgeyi görebilmelidir. */
  app.post("/api/dms/documents/:id/assign", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = assignSchema.parse(request.body);
    const access = await loadDocumentAccess(id, request.auth!.userId, "assign", request);
    const targetSubject = await subjectForSpace(body.userId, access.space, id);
    const targetCanSee = canSee(targetSubject, documentContext({ ...access.document, assigneeId: body.userId }, access.space, targetSubject.units)).allowed;
    const result = await assignDocument(request, access, body.revision, body.userId, body.note, targetCanSee);
    return { ok: true, ...result };
  });

  /** Atama adayları: belge kendisine atandığında onu görebilecek etkin kullanıcılar (birim rolleri, vekaletler, alan üyeleri, belge erişimi). */
  app.get("/api/dms/documents/:id/assignees", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const access = await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    return assigneeCandidates(access, request.auth!.userId);
  });

  app.delete("/api/dms/documents/:id", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = deleteSchema.parse(request.body ?? request.query);
    const access = await loadDocumentAccess(id, request.auth!.userId, "delete", request);
    await deleteDraft(request, access, body.revision);
    return reply.code(204).send();
  });

  app.get("/api/dms/documents/:id/comments", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    await loadDocumentAccess(id, request.auth!.userId, undefined, request);
    return listComments(id);
  });

  app.post("/api/dms/documents/:id/comments", { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 300, timeWindow: "1 hour" } } }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = commentSchema.parse(request.body);
    const action = body.kind === "OPINION" ? "review" : "comment";
    const access = await loadDocumentAccess(id, request.auth!.userId, action, request);
    const result = await addComment(request, access, body.body, body.kind);
    return reply.code(201).send(result);
  });

  app.get("/api/dms/documents/:id/grants", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    await loadDocumentAccess(id, request.auth!.userId, "manage_access", request);
    return listGrants(id);
  });

  app.post("/api/dms/documents/:id/grants", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = grantSchema.parse(request.body);
    const access = await loadDocumentAccess(id, request.auth!.userId, "manage_access", request);
    const permissions = body.permissions.filter((key): key is PermissionKey => isPermissionKey(key) && (assignablePermissionKeys as string[]).includes(key));
    if (!permissions.length) throw new AppError(400, "PERMISSIONS_INVALID", "Geçerli en az bir belge izni seçin.");
    // Erişim veren kişi belgenin gizlilik seviyesinden yüksek yetki devredemez.
    const clearance = Math.min(body.clearance, Math.max(confidentialityRank[access.document.confidentiality], 1));
    const grant = await addGrant(request, access, { userId: body.userId, permissions, clearance, expiresAt: body.expiresAt ?? null, reason: body.reason });
    return reply.code(201).send(grant);
  });

  app.delete("/api/dms/documents/:id/grants/:grantId", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id, grantId } = grantParams.parse(request.params);
    const access = await loadDocumentAccess(id, request.auth!.userId, "manage_access", request);
    await revokeGrant(request, access, grantId);
    return reply.code(204).send();
  });

  app.post("/api/dms/documents/:id/hold", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = holdSchema.parse(request.body);
    const auth = request.auth!;
    const access = await loadDocumentAccess(id, auth.userId, undefined, request);
    if (!access.isOwner) throw forbidden("Saklama kilidini yalnızca alan sahibi değiştirebilir.");
    if (access.context.closedSpace) throw new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır.");
    if (body.revision !== access.document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
    await prisma.$transaction(async (tx) => {
      const updated = await tx.document.updateMany({ where: { id, revision: body.revision }, data: { hold: body.hold, revision: { increment: 1 } } });
      if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
      await createActivityAudit(auditEntry(request, { action: "DOCUMENT_HOLD_UPDATED", objectId: id, objectName: access.document.title, spaceId: access.document.spaceId, metadata: { hold: body.hold }, actorRole: "Alan sahibi", documentVersion: access.document.currentVersion?.sequence ?? null }), tx);
    });
    return { ok: true, hold: body.hold };
  });
}
