import { randomUUID } from "node:crypto";
import { Prisma, type Document, type DocumentDecisionAction, type DocumentVersion, type SharedSpace } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import {
  assertTransition,
  defaultDocumentNumber,
  normalizeSearchText,
  type DocumentMetadata,
  type DocumentStatusValue,
  type ValidatedPage,
} from "../dms/domain.js";
import type { ValidatedDocumentFile } from "../dms/files.js";
import { documentStoragePath, type DocumentStorage } from "../dms/storage.js";
import { AppError, forbidden, notFound } from "../lib/errors.js";
import { hasPermission, Permission, RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { getSpaceAccess } from "./access.js";

export type SpaceAccessEntry = {
  id: string;
  name: string;
  kind: SharedSpace["kind"];
  department: string | null;
  visibility: SharedSpace["visibility"];
  closedAt: Date | null;
  nextcloudMountPoint: string | null;
  permissions: number;
  isOwner: boolean;
};

export type DocumentWithVersion = Document & { currentVersion: DocumentVersion | null };
export type DocumentAccess = {
  document: DocumentWithVersion;
  space: SharedSpace;
  permissions: number;
  isOwner: boolean;
};

const spaceClosed = () => new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır. Belge işlemleri yeniden açılana kadar kullanılamaz.");

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function auditEntry(request: FastifyRequest, event: {
  action: string;
  objectType?: string;
  objectId?: string | null;
  objectName?: string | null;
  spaceId?: string | null;
  userId?: string | null;
  outcome?: "SUCCESS" | "DENIED" | "FAILED";
  metadata?: Prisma.InputJsonValue;
}): Prisma.ActivityLogUncheckedCreateInput {
  return {
    userId: event.userId === undefined ? request.auth?.userId : event.userId,
    spaceId: event.spaceId ?? undefined,
    action: event.action,
    objectType: event.objectType ?? "document",
    objectId: event.objectId ?? undefined,
    objectName: event.objectName ?? undefined,
    outcome: event.outcome ?? "SUCCESS",
    ipAddress: request.ip,
    requestId: request.id,
    metadata: event.metadata,
  };
}

/** Kullanıcının görüntüleyebildiği tüm alanlar ve etkin izin bitleri (sahip, üye veya şirket içi görünürlük). */
export async function accessibleSpaces(userId: string): Promise<Map<string, SpaceAccessEntry>> {
  const spaces = await prisma.sharedSpace.findMany({
    where: {
      deletedAt: null,
      OR: [
        { ownerId: userId },
        { provisioningStatus: "ACTIVE", closedAt: null, visibility: "COMPANY_PUBLIC" },
        { provisioningStatus: "ACTIVE", closedAt: null, members: { some: { userId } } },
      ],
    },
    include: { members: { where: { userId }, select: { permissions: true } } },
  });
  return new Map(spaces.map((space) => {
    const isOwner = space.ownerId === userId;
    const publicPermissions = space.visibility === "COMPANY_PUBLIC" ? Permission.VIEW | Permission.DOWNLOAD : 0;
    const permissions = isOwner ? RolePermissions.OWNER : (space.members[0]?.permissions ?? 0) | publicPermissions;
    return [space.id, {
      id: space.id,
      name: space.name,
      kind: space.kind,
      department: space.department,
      visibility: space.visibility,
      closedAt: space.closedAt,
      nextcloudMountPoint: space.nextcloudMountPoint,
      permissions,
      isOwner,
    }];
  }));
}

/**
 * Belgeye erişimi alan üyeliği üzerinden çözer. Görüntüleme dışındaki işlemler kapalı alanlarda reddedilir
 * ve istenen açık izin biti denetlenir. Erişimi olmayan kullanıcıya belgenin varlığı ifşa edilmez.
 */
export async function getDocumentAccess(documentId: string, userId: string, required: number = Permission.VIEW): Promise<DocumentAccess> {
  const document = await prisma.document.findUnique({ where: { id: documentId }, include: { currentVersion: true } });
  if (!document) throw notFound("Belge bulunamadı.");
  const access = await getSpaceAccess(document.spaceId, userId);
  if (required !== Permission.VIEW) {
    if (access.space.closedAt) throw spaceClosed();
    if (!hasPermission(access.permissions, required)) throw forbidden();
  }
  return { document, space: access.space, permissions: access.permissions, isOwner: access.isOwner };
}

export function requireMountPoint(space: SharedSpace): string {
  if (!space.nextcloudMountPoint) throw new AppError(409, "SPACE_NOT_PROVISIONED", "Ortak alan dosya servisine henüz bağlanmadı.");
  return space.nextcloudMountPoint;
}

export function serializeVersion(version: DocumentVersion) {
  const { storagePath: _storagePath, size, ...rest } = version;
  void _storagePath;
  return { ...rest, size: size.toString() };
}

export function serializeDocument<T extends Document>(document: T) {
  return document;
}

export function documentFields(metadata: DocumentMetadata, number: string) {
  return {
    title: metadata.title,
    number,
    type: metadata.type,
    project: metadata.project,
    company: metadata.company,
    documentDate: metadata.documentDate,
    expiry: metadata.expiry,
    confidentiality: metadata.confidentiality,
    tags: metadata.tags,
    notes: metadata.notes,
  };
}

function metadataJson(metadata: DocumentMetadata, number: string): Prisma.InputJsonValue {
  return { ...metadata, number };
}

function numberConflict(): AppError {
  return new AppError(409, "DOCUMENT_NUMBER_EXISTS", "Bu belge numarası bu ortak alanda kullanılıyor veya kayıt başka bir işlemle değişti.", { fields: { number: ["Bu belge numarası aynı ortak alanda başka bir belgeye ait."] } });
}

export type CreateDocumentInput = {
  request: FastifyRequest;
  userId: string;
  space: SharedSpace;
  file: ValidatedDocumentFile;
  metadata: DocumentMetadata;
  documentId?: string;
  source?: "UPLOAD" | "GMAIL";
  intakeNote?: string;
};

export type CreateDocumentResult = {
  id: string;
  versionId: string;
  duplicate: { id: string; title: string } | null;
  replayed: boolean;
};

/**
 * Yeni belge: dosya önce Nextcloud'a yazılır, ardından belge/sürüm/iş/denetim kayıtları tek transaction ile
 * oluşturulur. Transaction başarısız olursa yüklenen dosya geri alınır. `documentId` verilirse aynı kimlik ve
 * aynı içerikle yapılan tekrar yükleme yeni kayıt açmaz (idempotent yükleme).
 */
export async function createDocument(storage: DocumentStorage, input: CreateDocumentInput): Promise<CreateDocumentResult> {
  const { request, userId, space, file, metadata } = input;
  const mountPoint = requireMountPoint(space);
  const documentId = input.documentId ?? randomUUID();

  if (input.documentId) {
    const previous = await prisma.document.findUnique({
      where: { id: documentId },
      include: { versions: { where: { sequence: 1 }, take: 1 } },
    });
    if (previous) {
      const first = previous.versions[0];
      if (previous.spaceId !== space.id || previous.createdById !== userId || first?.sha256 !== file.sha256) {
        throw new AppError(409, "UPLOAD_ID_CONFLICT", "Yükleme kimliği farklı bir dosya için kullanılmış.");
      }
      return { id: previous.id, versionId: first.id, duplicate: null, replayed: true };
    }
  }

  if (space.usedBytes + BigInt(file.size) > space.quotaBytes) {
    throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Ortak alanın kullanılabilir alanı yetersiz.");
  }

  const number = metadata.number || defaultDocumentNumber(documentId);
  const duplicate = await prisma.document.findFirst({
    where: { spaceId: space.id, currentVersion: { sha256: file.sha256 } },
    select: { id: true, title: true },
  });
  const versionId = randomUUID();
  const storagePath = documentStoragePath(documentId, versionId, file.filename);
  await storage.put(mountPoint, storagePath, file.bytes, file.mime);

  try {
    await prisma.$transaction(async (tx) => {
      await tx.document.create({ data: { id: documentId, spaceId: space.id, ...documentFields(metadata, number), createdById: userId } });
      await tx.documentVersion.create({
        data: {
          id: versionId,
          documentId,
          sequence: 1,
          storagePath,
          filename: file.filename,
          mime: file.mime,
          size: BigInt(file.size),
          sha256: file.sha256,
          metadata: metadataJson(metadata, number),
          createdById: userId,
        },
      });
      await tx.document.update({ where: { id: documentId }, data: { currentVersionId: versionId } });
      await tx.documentJob.create({ data: { versionId } });
      await tx.sharedSpace.update({ where: { id: space.id }, data: { usedBytes: { increment: BigInt(file.size) } } });
      if (space.kind === "INTAKE") {
        await tx.intakeRecord.create({ data: { documentId, sourceSpaceId: space.id, source: input.source ?? "UPLOAD", status: "PENDING" } });
      }
      await tx.activityLog.create({
        data: auditEntry(request, {
          action: "DOCUMENT_CREATED",
          objectId: documentId,
          objectName: metadata.title,
          spaceId: space.id,
          userId,
          metadata: { number, type: metadata.type, filename: file.filename, size: file.size, sha256: file.sha256, source: input.source ?? "UPLOAD", duplicateOf: duplicate?.id ?? null },
        }),
      });
    });
  } catch (error) {
    await storage.delete(mountPoint, storagePath).catch(() => undefined);
    if (isUniqueViolation(error)) throw numberConflict();
    throw error;
  }
  return { id: documentId, versionId, duplicate, replayed: false };
}

export type VersionContent =
  | { kind: "file"; file: ValidatedDocumentFile }
  | { kind: "copy"; source: DocumentVersion }
  | { kind: "generated"; bytes: Buffer; filename: string; mime: string; sha256: string; pages: ValidatedPage[]; processor: string };

export type AppendVersionInput = {
  request: FastifyRequest;
  userId: string;
  document: DocumentWithVersion;
  space: SharedSpace;
  expectedRevision: number;
  content: VersionContent;
  metadata: DocumentMetadata;
  documentPatch?: { spaceId?: string; type?: string };
  audit: { action: string; metadata?: Prisma.InputJsonValue };
  extend?: (tx: Prisma.TransactionClient, versionId: string) => Promise<void>;
};

/**
 * Belgeye yeni sürüm ekler. Üstveri değişikliği ve geri alma önceki dosyayı paylaşır (yeniden yükleme yok);
 * yeni dosya/üretilmiş içerik önce Nextcloud'a yazılır. Belge satırı iyimser sürüm numarasıyla
 * (`revision`) güncellenir; eşzamanlı yazma 409 ile reddedilir. Yeni sürüm belgeyi taslağa döndürür.
 */
export async function appendVersion(storage: DocumentStorage, input: AppendVersionInput): Promise<{ versionId: string; sequence: number }> {
  const { request, userId, document, space, expectedRevision, content, metadata } = input;
  const mountPoint = requireMountPoint(space);
  if (["REVIEW", "ARCHIVED"].includes(document.status)) {
    throw new AppError(409, "DOCUMENT_LOCKED", "Onaydaki veya arşivdeki belge değiştirilemez.");
  }
  if (expectedRevision !== document.revision) {
    throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyip tekrar deneyin.");
  }
  const number = metadata.number || document.number;
  const versionId = randomUUID();
  const uploaded = content.kind === "file"
    ? { bytes: content.file.bytes, filename: content.file.filename, mime: content.file.mime, sha256: content.file.sha256 }
    : content.kind === "generated"
      ? { bytes: content.bytes, filename: content.filename, mime: content.mime, sha256: content.sha256 }
      : null;
  const storagePath = uploaded ? documentStoragePath(document.id, versionId, uploaded.filename) : content.kind === "copy" ? content.source.storagePath : "";
  if (uploaded) {
    if (space.usedBytes + BigInt(uploaded.bytes.length) > space.quotaBytes) {
      throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Ortak alanın kullanılabilir alanı yetersiz.");
    }
    await storage.put(mountPoint, storagePath, uploaded.bytes, uploaded.mime);
  }

  try {
    const sequence = await prisma.$transaction(async (tx) => {
      const nextSequence = (await tx.documentVersion.count({ where: { documentId: document.id } })) + 1;
      const source = content.kind === "copy" ? content.source : null;
      await tx.documentVersion.create({
        data: {
          id: versionId,
          documentId: document.id,
          sequence: nextSequence,
          storagePath,
          filename: uploaded?.filename ?? source!.filename,
          mime: uploaded?.mime ?? source!.mime,
          size: uploaded ? BigInt(uploaded.bytes.length) : source!.size,
          sha256: uploaded?.sha256 ?? source!.sha256,
          metadata: metadataJson(metadata, number),
          pageCount: content.kind === "generated" ? content.pages.length : source?.pageCount ?? 0,
          processing: content.kind === "generated" ? "READY" : source ? source.processing : "QUEUED",
          processor: content.kind === "generated" ? content.processor : source?.processor ?? "",
          createdById: userId,
        },
      });
      const updated = await tx.document.updateMany({
        where: { id: document.id, revision: expectedRevision },
        data: {
          ...documentFields(metadata, number),
          ...(input.documentPatch?.type ? { type: input.documentPatch.type } : {}),
          ...(input.documentPatch?.spaceId ? { spaceId: input.documentPatch.spaceId } : {}),
          currentVersionId: versionId,
          status: "DRAFT",
          revision: { increment: 1 },
        },
      });
      if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
      if (content.kind === "generated") {
        await tx.documentPage.createMany({
          data: content.pages.map((page) => ({ versionId, number: page.number, text: page.text, searchText: normalizeSearchText(page.text), confidence: page.confidence })),
        });
      } else if (source && source.processing === "READY") {
        const pages = await tx.documentPage.findMany({ where: { versionId: source.id }, orderBy: { number: "asc" } });
        if (pages.length) {
          await tx.documentPage.createMany({
            data: pages.map((page) => ({ versionId, number: page.number, text: page.text, searchText: page.searchText, confidence: page.confidence })),
          });
        }
      } else {
        await tx.documentJob.create({ data: { versionId } });
      }
      if (uploaded) {
        await tx.sharedSpace.update({ where: { id: space.id }, data: { usedBytes: { increment: BigInt(uploaded.bytes.length) } } });
      }
      await tx.activityLog.create({
        data: auditEntry(request, {
          action: input.audit.action,
          objectId: document.id,
          objectName: metadata.title,
          spaceId: input.documentPatch?.spaceId ?? space.id,
          userId,
          metadata: { sequence: nextSequence, versionId, ...(input.audit.metadata && typeof input.audit.metadata === "object" && !Array.isArray(input.audit.metadata) ? input.audit.metadata : {}) },
        }),
      });
      if (input.extend) await input.extend(tx, versionId);
      return nextSequence;
    });
    return { versionId, sequence };
  } catch (error) {
    if (uploaded) await storage.delete(mountPoint, storagePath).catch(() => undefined);
    if (isUniqueViolation(error)) throw numberConflict();
    throw error;
  }
}

export type TransitionInput = {
  request: FastifyRequest;
  userId: string;
  access: DocumentAccess;
  action: DocumentDecisionAction;
  expectedRevision: number;
  reason: string;
};

/** Onay iş akışı geçişi: durum kuralları, tam sürüm bağlama ve karar/denetim kayıtları tek transaction'da. */
export async function applyTransition(input: TransitionInput): Promise<DocumentStatusValue> {
  const { request, userId, access, action, expectedRevision, reason } = input;
  const { document } = access;
  if (expectedRevision !== document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
  const next = assertTransition(document.status, action);
  if (action === "REJECT" && !reason) throw new AppError(400, "REJECT_REASON_REQUIRED", "Düzeltme gerekçesi yazın.");
  if (action === "SUBMIT" && (!document.number || !document.title || !document.type)) {
    throw new AppError(400, "DOCUMENT_INCOMPLETE", "Zorunlu belge bilgileri eksik.");
  }
  if (!document.currentVersionId) throw new AppError(409, "DOCUMENT_VERSION_MISSING", "Belgenin güncel sürümü bulunamadı.");
  const auditActions: Record<DocumentDecisionAction, string> = {
    SUBMIT: "DOCUMENT_SUBMITTED",
    APPROVE: "DOCUMENT_APPROVED",
    REJECT: "DOCUMENT_REJECTED",
    ARCHIVE: "DOCUMENT_ARCHIVED",
    RESTORE: "DOCUMENT_RESTORED",
  };
  await prisma.$transaction(async (tx) => {
    const updated = await tx.document.updateMany({
      where: { id: document.id, revision: expectedRevision },
      data: {
        status: next,
        ...(action === "APPROVE" ? { releasedVersionId: document.currentVersionId } : {}),
        revision: { increment: 1 },
      },
    });
    if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
    await tx.documentDecision.create({ data: { documentId: document.id, versionId: document.currentVersionId!, action, reason, actorId: userId } });
    await tx.activityLog.create({
      data: auditEntry(request, {
        action: auditActions[action],
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId,
        metadata: { versionId: document.currentVersionId, previousStatus: document.status, nextStatus: next, reason: reason || undefined },
      }),
    });
  });
  return next;
}

export type ProcessingInput = { pages: ValidatedPage[]; processor: string } | { error: string };

/**
 * Tarayıcıda çıkarılan metni kalıcılaştırır. Sayfa ekleme idempotenttir; yarıda kalan istek güvenle
 * yinelenebilir. Hazır sürüm ikinci kez işlenmez.
 */
export async function recordProcessing(request: FastifyRequest, userId: string, access: DocumentAccess, version: DocumentVersion, input: ProcessingInput): Promise<{ alreadyProcessed: boolean; pages: number }> {
  if (version.processing === "READY") return { alreadyProcessed: true, pages: version.pageCount };
  if ("error" in input) {
    const error = input.error.slice(0, 300);
    await prisma.$transaction([
      prisma.documentVersion.updateMany({ where: { id: version.id, processing: { not: "READY" } }, data: { processing: "FAILED", error } }),
      prisma.documentJob.updateMany({ where: { versionId: version.id, status: { not: "READY" } }, data: { status: "FAILED", error, attempts: { increment: 1 } } }),
      prisma.activityLog.create({
        data: auditEntry(request, { action: "DOCUMENT_PROCESSING_FAILED", objectId: access.document.id, objectName: access.document.title, spaceId: access.document.spaceId, userId, outcome: "FAILED", metadata: { versionId: version.id, error } }),
      }),
    ]);
    return { alreadyProcessed: false, pages: 0 };
  }
  const rows = input.pages.map((page) => ({ versionId: version.id, number: page.number, text: page.text, searchText: normalizeSearchText(page.text), confidence: page.confidence }));
  for (let index = 0; index < rows.length; index += 200) {
    await prisma.documentPage.createMany({ data: rows.slice(index, index + 200), skipDuplicates: true });
  }
  await prisma.$transaction([
    prisma.documentVersion.update({ where: { id: version.id }, data: { processing: "READY", pageCount: rows.length, processor: input.processor.slice(0, 100), error: "" } }),
    prisma.documentJob.upsert({
      where: { versionId: version.id },
      create: { versionId: version.id, status: "READY", attempts: 1 },
      update: { status: "READY", error: "", attempts: { increment: 1 } },
    }),
    prisma.activityLog.create({
      data: auditEntry(request, { action: "DOCUMENT_PROCESSED", objectId: access.document.id, objectName: access.document.title, spaceId: access.document.spaceId, userId, metadata: { versionId: version.id, pages: rows.length, processor: input.processor.slice(0, 100) } }),
    }),
  ]);
  return { alreadyProcessed: false, pages: rows.length };
}

export type DocumentListQuery = { space?: string; status?: DocumentStatusValue; type?: string; q?: string; page: number };

const pageSize = 30;
const listLimit = 2000;

/**
 * Üstveri ve içerik araması. Sonuçlar yalnız erişilebilir alanlarla sınırlıdır; sayfa metni yalnız
 * üyelik süzgecinden geçen belgelerin güncel sürümlerinde aranır.
 */
export async function listDocuments(userId: string, query: DocumentListQuery) {
  const spaces = await accessibleSpaces(userId);
  const spaceIds = query.space ? (spaces.has(query.space) ? [query.space] : []) : [...spaces.keys()];
  if (!spaceIds.length) return { documents: [], total: 0, page: 1, pages: 1 };
  const rows = await prisma.document.findMany({
    where: {
      spaceId: { in: spaceIds },
      ...(query.status ? { status: query.status } : { status: { not: "ARCHIVED" } }),
      ...(query.type ? { type: query.type } : {}),
    },
    include: {
      currentVersion: { select: { id: true, filename: true, mime: true, size: true, pageCount: true, processing: true, error: true } },
      space: { select: { id: true, name: true, kind: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: listLimit,
  });
  const normalizedQuery = normalizeSearchText((query.q ?? "").slice(0, 200)).trim();
  let matched = rows.map((row) => ({ ...row, matchPage: null as number | null, excerpt: null as string | null }));
  if (normalizedQuery) {
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
    const hits = await prisma.documentPage.findMany({
      where: { searchText: { contains: normalizedQuery }, version: { currentFor: { is: { spaceId: { in: spaceIds } } } } },
      select: { versionId: true, number: true, text: true },
      orderBy: [{ versionId: "asc" }, { number: "asc" }],
      take: 3000,
    });
    const byVersion = new Map<string, { number: number; text: string }>();
    for (const hit of hits) if (!byVersion.has(hit.versionId)) byVersion.set(hit.versionId, hit);
    matched = matched
      .filter((row) => tokens.every((token) => normalizeSearchText([row.title, row.number, row.project, row.company, row.tags, row.type].join(" ")).includes(token)) || (row.currentVersionId ? byVersion.has(row.currentVersionId) : false))
      .map((row) => {
        const hit = row.currentVersionId ? byVersion.get(row.currentVersionId) : undefined;
        return { ...row, matchPage: hit?.number ?? null, excerpt: hit ? hit.text.slice(0, 240) : null };
      });
  }
  const total = matched.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, query.page), pageCount);
  return {
    documents: matched.slice((page - 1) * pageSize, page * pageSize).map((row) => ({
      ...row,
      permissions: spaces.get(row.spaceId)?.permissions ?? 0,
      currentVersion: row.currentVersion ? { ...row.currentVersion, size: row.currentVersion.size.toString() } : null,
    })),
    total,
    page,
    pages: pageCount,
  };
}

export async function documentStats(userId: string) {
  const spaces = await accessibleSpaces(userId);
  const spaceIds = [...spaces.keys()];
  if (!spaceIds.length) return { total: 0, review: 0, pages: 0, bytes: "0", expiring: 0, pending: 0, archived: 0 };
  const rows = await prisma.document.findMany({
    where: { spaceId: { in: spaceIds } },
    select: { status: true, expiry: true, currentVersion: { select: { pageCount: true, size: true, processing: true } } },
  });
  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  return {
    total: rows.filter((row) => row.status !== "ARCHIVED").length,
    review: rows.filter((row) => row.status === "REVIEW").length,
    pages: rows.reduce((sum, row) => sum + (row.currentVersion?.pageCount ?? 0), 0),
    bytes: rows.reduce((sum, row) => sum + (row.currentVersion?.size ?? 0n), 0n).toString(),
    expiring: rows.filter((row) => row.status !== "ARCHIVED" && row.expiry && row.expiry >= today && row.expiry <= horizon).length,
    pending: rows.filter((row) => row.currentVersion && row.currentVersion.processing !== "READY").length,
    archived: rows.filter((row) => row.status === "ARCHIVED").length,
  };
}

export async function pendingJobs(userId: string) {
  const spaces = await accessibleSpaces(userId);
  const spaceIds = [...spaces.keys()];
  if (!spaceIds.length) return [];
  const jobs = await prisma.documentJob.findMany({
    where: { status: { not: "READY" }, version: { document: { spaceId: { in: spaceIds } } } },
    include: { version: { select: { id: true, filename: true, mime: true, sequence: true, document: { select: { id: true, title: true, spaceId: true, currentVersionId: true } } } } },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  return jobs.map((job) => ({
    id: job.id,
    status: job.status,
    attempts: job.attempts,
    error: job.error,
    createdAt: job.createdAt,
    versionId: job.version.id,
    filename: job.version.filename,
    mime: job.version.mime,
    sequence: job.version.sequence,
    documentId: job.version.document.id,
    title: job.version.document.title,
    spaceId: job.version.document.spaceId,
    isCurrent: job.version.document.currentVersionId === job.version.id,
    canProcess: hasPermission(spaces.get(job.version.document.spaceId)?.permissions ?? 0, Permission.EDIT),
  }));
}

/** JSON envanter: belge bilgileri, sürüm kimlikleri ve dosya özetleri. Depolama yolları dışarı verilmez. */
export async function exportManifest(userId: string) {
  const spaces = await accessibleSpaces(userId);
  const spaceIds = [...spaces.keys()];
  const documents = spaceIds.length ? await prisma.document.findMany({ where: { spaceId: { in: spaceIds } }, orderBy: { createdAt: "asc" } }) : [];
  const versions = spaceIds.length ? await prisma.documentVersion.findMany({ where: { document: { spaceId: { in: spaceIds } } }, orderBy: [{ documentId: "asc" }, { sequence: "asc" }] }) : [];
  return {
    format: "buray-file-hub-document-manifest-v1",
    exportedAt: new Date().toISOString(),
    spaces: spaceIds.map((id) => ({ id, name: spaces.get(id)!.name, kind: spaces.get(id)!.kind })),
    documents,
    versions: versions.map((version) => serializeVersion(version)),
  };
}
