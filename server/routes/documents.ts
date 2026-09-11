import { Readable } from "node:stream";
import type { MultipartFile, MultipartValue } from "@fastify/multipart";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { documentTypes, parseDocumentMetadata, metadataFromDocument, validateExtractedPages } from "../dms/domain.js";
import { documentAccept, previewableMimeTypes, validateDocumentFile, type ValidatedDocumentFile } from "../dms/files.js";
import { gmailConfigured } from "../dms/gmail.js";
import { suggestDocumentMetadata } from "../dms/metadata-extraction.js";
import { DocumentStorage } from "../dms/storage.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { Permission, permissionNames } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { requireSpacePermission } from "../services/access.js";
import { writeAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import {
  appendVersion,
  applyTransition,
  auditEntry,
  createDocument,
  documentStats,
  exportManifest,
  getDocumentAccess,
  listDocuments,
  pendingJobs,
  recordProcessing,
  requireMountPoint,
  serializeVersion,
} from "../services/documents.js";
import { classifyAndRoute, gmailConfigFrom, type RoutingResult } from "../services/intake.js";

const documentParams = z.object({ id: z.string().uuid() });
const listQuery = z.object({
  space: z.string().uuid().optional(),
  status: z.enum(["DRAFT", "REVIEW", "APPROVED", "REJECTED", "ARCHIVED"]).optional(),
  type: z.enum(documentTypes).optional(),
  q: z.string().max(200).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
const versionQuery = z.object({ version: z.string().uuid().optional() });
const fileQuery = z.object({ version: z.string().uuid().optional(), disposition: z.enum(["attachment", "inline"]).default("attachment") });
const createFields = z.object({ spaceId: z.string().uuid(), metadata: z.string().min(2).max(20_000), uploadId: z.string().uuid().optional() });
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
const transitionSchema = z.object({ revision: z.number().int().min(1) }).strict();
const decisionSchema = z.object({ revision: z.number().int().min(1), action: z.enum(["approve", "reject"]), reason: z.string().trim().max(1000).default("") }).strict();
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

export async function documentRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  const storage = new DocumentStorage(nextcloud);

  app.get("/api/dms/settings", { preHandler: [requireAuth] }, async () => ({
    maxDocumentBytes: config.DMS_MAX_DOCUMENT_BYTES,
    documentTypes: [...documentTypes],
    accept: documentAccept,
    contractReviewConfigured: Boolean(config.OPENAI_API_KEY),
    contractModel: config.OPENAI_CONTRACT_MODEL,
    gmailIntakeSpaceId: gmailConfigured(gmailConfigFrom(config)) ? config.GMAIL_INTAKE_SPACE_ID ?? null : null,
  }));

  app.get("/api/dms/documents", { preHandler: [requireAuth] }, async (request) => {
    const query = listQuery.parse(request.query);
    return listDocuments(request.auth!.userId, query);
  });

  app.get("/api/dms/stats", { preHandler: [requireAuth] }, async (request) => documentStats(request.auth!.userId));

  app.get("/api/dms/jobs", { preHandler: [requireAuth] }, async (request) => pendingJobs(request.auth!.userId));

  app.get("/api/dms/export", { preHandler: [requireAuth], config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (request, reply) => {
    const manifest = await exportManifest(request.auth!.userId);
    await writeAudit(request, { action: "DOCUMENT_MANIFEST_EXPORTED", objectType: "document", objectName: "Belge envanteri JSON", metadata: { documents: manifest.documents.length, versions: manifest.versions.length } });
    reply.header("Content-Type", "application/json; charset=utf-8");
    reply.header("Content-Disposition", `attachment; filename="buray-belge-envanteri-${new Date().toISOString().slice(0, 10)}.json"`);
    return JSON.stringify(manifest, null, 2);
  });

  app.post("/api/dms/documents", { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (request, reply) => {
    const auth = request.auth!;
    const { fields, file } = await readMultipart(request);
    const body = createFields.parse({ spaceId: fields.spaceId, metadata: fields.metadata, uploadId: fields.uploadId || undefined });
    const access = await requireSpacePermission(body.spaceId, auth.userId, Permission.UPLOAD);
    requireMountPoint(access.space);
    const metadata = parseDocumentMetadata(parseJsonField(body.metadata));
    const validated = requireFile(file, config);
    const result = await createDocument(storage, { request, userId: auth.userId, space: access.space, file: validated, metadata, documentId: body.uploadId, source: "UPLOAD" });
    return reply.code(result.replayed ? 200 : 201).send(result);
  });

  app.get("/api/dms/documents/:id", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const access = await getDocumentAccess(id, request.auth!.userId);
    const [versions, decisions, intake, reviewCount] = await Promise.all([
      prisma.documentVersion.findMany({ where: { documentId: id }, orderBy: { sequence: "desc" }, include: { createdBy: { select: { id: true, displayName: true } } } }),
      prisma.documentDecision.findMany({ where: { documentId: id }, orderBy: { createdAt: "desc" }, include: { actor: { select: { id: true, displayName: true } } } }),
      prisma.intakeRecord.findUnique({ where: { documentId: id }, include: { targetSpace: { select: { id: true, name: true } } } }),
      prisma.contractReview.count({ where: { documentId: id } }),
    ]);
    const { currentVersion, ...document } = access.document;
    return {
      document,
      currentVersion: currentVersion ? serializeVersion(currentVersion) : null,
      versions: versions.map((version) => serializeVersion(version)),
      decisions,
      intake,
      reviewCount,
      permissions: permissionNames(access.permissions),
      isOwner: access.isOwner,
      space: { id: access.space.id, name: access.space.name, kind: access.space.kind, closedAt: access.space.closedAt },
    };
  });

  app.get("/api/dms/documents/:id/activity", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    await getDocumentAccess(id, request.auth!.userId);
    return prisma.activityLog.findMany({
      where: { objectType: "document", objectId: id },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { user: { select: { id: true, displayName: true } } },
    });
  });

  app.get("/api/dms/documents/:id/pages", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const { version } = versionQuery.parse(request.query);
    const access = await getDocumentAccess(id, request.auth!.userId);
    const versionId = version ?? access.document.currentVersionId;
    if (!versionId) return [];
    const record = await prisma.documentVersion.findFirst({ where: { id: versionId, documentId: id }, select: { id: true } });
    if (!record) throw notFound("Sürüm bulunamadı.");
    return prisma.documentPage.findMany({ where: { versionId }, orderBy: { number: "asc" }, select: { number: true, text: true, confidence: true } });
  });

  // Yükleme öncesi belge bilgisi önerisi: istemci ilk sayfaların metnini gönderir; içerik kaydedilmez, yalnız
  // kural tabanlı öneri döner. Aynı kurallar kayıtlı belgeler için aşağıdaki GET ucunda kullanılır.
  app.post("/api/dms/suggestions", { preHandler: [requireAuth, requireCsrf], bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: 300, timeWindow: "1 hour" } } }, async (request) => {
    const body = suggestionSchema.parse(request.body);
    const pages = validateExtractedPages(body.pages);
    return suggestDocumentMetadata({ filename: body.filename, text: pages.map((page) => page.text).join("\n") });
  });

  app.get("/api/dms/documents/:id/suggestions", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const access = await getDocumentAccess(id, request.auth!.userId);
    const version = access.document.currentVersion;
    const pages = version ? await prisma.documentPage.findMany({ where: { versionId: version.id }, orderBy: { number: "asc" }, take: 10, select: { text: true } }) : [];
    const suggestions = suggestDocumentMetadata({ filename: version?.filename ?? "", text: pages.map((page) => page.text).join("\n") });
    return { ...suggestions, type: suggestions.fields.type ?? "Diğer", number: suggestions.fields.number ?? "" };
  });

  app.get("/api/dms/documents/:id/file", { preHandler: [requireAuth] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const query = fileQuery.parse(request.query);
    const access = await getDocumentAccess(id, request.auth!.userId);
    if (!(access.permissions & Permission.DOWNLOAD)) throw forbidden("Bu belgeyi indirme yetkiniz yok.");
    const versionId = query.version ?? access.document.currentVersionId;
    const version = versionId ? await prisma.documentVersion.findFirst({ where: { id: versionId, documentId: id } }) : null;
    if (!version) throw notFound("Sürüm bulunamadı.");
    const response = await storage.get(requireMountPoint(access.space), version.storagePath);
    const disposition = query.disposition === "inline" && previewableMimeTypes.has(version.mime) ? "inline" : "attachment";
    reply.header("Content-Type", version.mime);
    reply.header("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(version.filename)}`);
    reply.header("Content-Length", version.size.toString());
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    await writeAudit(request, { spaceId: access.document.spaceId, action: disposition === "inline" ? "DOCUMENT_FILE_PREVIEWED" : "DOCUMENT_FILE_DOWNLOADED", objectType: "document", objectId: id, objectName: access.document.title, metadata: { versionId: version.id, sequence: version.sequence, filename: version.filename } });
    if (!response.body) return reply.code(204).send();
    return reply.send(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream));
  });

  app.post("/api/dms/documents/:id/processing", { preHandler: [requireAuth, requireCsrf], bodyLimit: 12 * 1024 * 1024 }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = processingSchema.parse(request.body);
    const auth = request.auth!;
    const access = await getDocumentAccess(id, auth.userId, Permission.EDIT);
    const version = await prisma.documentVersion.findFirst({ where: { id: body.versionId, documentId: id } });
    if (!version) throw notFound("Sürüm bulunamadı.");
    if (body.error) {
      const result = await recordProcessing(request, auth.userId, access, version, { error: body.error });
      return { ok: true, ...result, routing: null };
    }
    const pages = validateExtractedPages(body.pages);
    const result = await recordProcessing(request, auth.userId, access, version, { pages, processor: body.processor || "browser" });
    let routing: RoutingResult | null = null;
    if (access.space.kind === "INTAKE" && version.id === access.document.currentVersionId) {
      try {
        routing = await classifyAndRoute(storage, request, auth.userId, id);
      } catch (error) {
        request.log.warn({ err: error, documentId: id }, "intake routing failed after processing");
        routing = { status: "needs_review", reason: "Yönlendirme tamamlanamadı; belge kabul alanında kontrol edin." };
      }
    }
    return { ok: true, ...result, routing };
  });

  app.post("/api/dms/documents/:id/versions", { preHandler: [requireAuth, requireCsrf], config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const auth = request.auth!;
    const { fields, file } = await readMultipart(request);
    const body = versionFields.parse({ revision: fields.revision });
    const access = await getDocumentAccess(id, auth.userId, Permission.EDIT);
    const validated = requireFile(file, config);
    const result = await appendVersion(storage, {
      request,
      userId: auth.userId,
      document: access.document,
      space: access.space,
      expectedRevision: body.revision,
      content: { kind: "file", file: validated },
      metadata: metadataFromDocument(access.document),
      audit: { action: "DOCUMENT_VERSION_ADDED", metadata: { filename: validated.filename, size: validated.size, sha256: validated.sha256 } },
    });
    return reply.code(201).send({ id, ...result });
  });

  app.post("/api/dms/documents/:id/metadata", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = metadataSchema.parse(request.body);
    const auth = request.auth!;
    const access = await getDocumentAccess(id, auth.userId, Permission.EDIT);
    if (!access.document.currentVersion) throw new AppError(409, "DOCUMENT_VERSION_MISSING", "Belgenin güncel sürümü bulunamadı.");
    const metadata = parseDocumentMetadata(body.metadata);
    const result = await appendVersion(storage, {
      request,
      userId: auth.userId,
      document: access.document,
      space: access.space,
      expectedRevision: body.revision,
      content: { kind: "copy", source: access.document.currentVersion },
      metadata,
      audit: { action: "DOCUMENT_METADATA_UPDATED", metadata: { previousTitle: access.document.title, previousType: access.document.type } },
    });
    return reply.code(201).send({ id, ...result });
  });

  app.post("/api/dms/documents/:id/rollback", { preHandler: [requireAuth, requireCsrf] }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = rollbackSchema.parse(request.body);
    const auth = request.auth!;
    const access = await getDocumentAccess(id, auth.userId, Permission.EDIT);
    const source = await prisma.documentVersion.findFirst({ where: { id: body.versionId, documentId: id } });
    if (!source) throw notFound("Sürüm bulunamadı.");
    const metadata = parseDocumentMetadata(source.metadata);
    const result = await appendVersion(storage, {
      request,
      userId: auth.userId,
      document: access.document,
      space: access.space,
      expectedRevision: body.revision,
      content: { kind: "copy", source },
      metadata,
      audit: { action: "DOCUMENT_ROLLED_BACK", metadata: { sourceVersionId: source.id, sourceSequence: source.sequence } },
    });
    return reply.code(201).send({ id, ...result });
  });

  for (const [route, action] of [["submit", "SUBMIT"], ["archive", "ARCHIVE"], ["restore", "RESTORE"]] as const) {
    app.post(`/api/dms/documents/:id/${route}`, { preHandler: [requireAuth, requireCsrf] }, async (request) => {
      const { id } = documentParams.parse(request.params);
      const body = transitionSchema.parse(request.body);
      const auth = request.auth!;
      const access = await getDocumentAccess(id, auth.userId, Permission.EDIT);
      const status = await applyTransition({ request, userId: auth.userId, access, action, expectedRevision: body.revision, reason: "" });
      return { ok: true, status };
    });
  }

  app.post("/api/dms/documents/:id/decision", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = decisionSchema.parse(request.body);
    const auth = request.auth!;
    const access = await getDocumentAccess(id, auth.userId, Permission.APPROVE);
    const status = await applyTransition({ request, userId: auth.userId, access, action: body.action === "approve" ? "APPROVE" : "REJECT", expectedRevision: body.revision, reason: body.reason });
    return { ok: true, status };
  });

  app.post("/api/dms/documents/:id/hold", { preHandler: [requireAuth, requireCsrf] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = holdSchema.parse(request.body);
    const auth = request.auth!;
    const access = await getDocumentAccess(id, auth.userId, Permission.EDIT);
    if (!access.isOwner) throw forbidden("Saklama kilidini yalnızca alan sahibi değiştirebilir.");
    if (body.revision !== access.document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
    await prisma.$transaction(async (tx) => {
      const updated = await tx.document.updateMany({ where: { id, revision: body.revision }, data: { hold: body.hold, revision: { increment: 1 } } });
      if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
      await tx.activityLog.create({
        data: auditEntry(request, { action: "DOCUMENT_HOLD_UPDATED", objectId: id, objectName: access.document.title, spaceId: access.document.spaceId, metadata: { hold: body.hold } }),
      });
    });
    return { ok: true, hold: body.hold };
  });
}
