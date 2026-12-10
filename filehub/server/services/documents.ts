import { randomUUID } from "node:crypto";
import { Prisma, type Document, type DocumentVersion, type SharedSpace, type StorageOperation } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { pendingStatuses, type DocumentStatusValue, type PermissionKey } from "../access/catalog.js";
import { documentContext, loadDocumentAccess, type DocumentAccess, type DocumentWithVersion } from "../access/guard.js";
import { type DocumentContext } from "../access/policy.js";
import { describeGrant, type SubjectDetails } from "../access/subject.js";
import { metadataAuditDiff, metadataFromDocument, normalizeSearchText, type DocumentMetadata, type ValidatedPage } from "../dms/domain.js";
import { dynamicMetadataAuditDiff } from "../dms/dynamic-metadata.js";
import type { ValidatedDocumentFile } from "../dms/files.js";
import type { MalwareScanner } from "../dms/malware.js";
import { documentStoragePath, type DocumentStorage } from "../dms/storage.js";
import { AppError, forbidden } from "../lib/errors.js";
import { Permission } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { createActivityAudit, auditEntry } from "./audit.js";
import { assertMetadataSchemaCurrent, resolveDocumentMetadata } from "./document-types.js";
import { issueDocumentNumber, type IssuedNumber } from "./document-codes.js";
import { enqueueProcessingFailureNotification } from "./notifications.js";
import { assertNoActiveStorageOperation, assertStorageOperationLease, beginStorageOperation, completeStorageOperation, markStorageWritten, requestStorageRecovery, reservedStorageBytes } from "./storage-operations.js";

export { auditEntry } from "./audit.js";
export type { DocumentAccess, DocumentWithVersion } from "../access/guard.js";

const spaceClosed = () => new AppError(409, "SPACE_CLOSED", "Bu ortak alan kapalıdır. Belge işlemleri yeniden açılana kadar kullanılamaz.");

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Eski imza ile uyumlu belge erişimi (sözleşme incelemesi ve belge kabul rotaları): görünürlük yeni yetki motoruyla
 * çözülür; istenen eski izin biti belge izinlerine eşlenir (EDIT → document.edit, APPROVE → document.approve, ...).
 * Durum kuralları burada uygulanmaz; çağıran taraf kendi kilit kontrolünü yapar.
 */
export async function getDocumentAccess(documentId: string, userId: string, required: number = Permission.VIEW, request?: FastifyRequest): Promise<{ document: DocumentWithVersion; space: SharedSpace; permissions: number; isOwner: boolean; access: DocumentAccess }> {
  const access = await loadDocumentAccess(documentId, userId, undefined, request);
  const requiredKeys: PermissionKey[] = [];
  if (required & Permission.EDIT) requiredKeys.push("document.edit");
  if (required & Permission.APPROVE) requiredKeys.push("document.approve");
  if (required & Permission.DOWNLOAD) requiredKeys.push("document.download");
  if (required & Permission.UPLOAD) requiredKeys.push("document.create");
  if (requiredKeys.length) {
    if (access.context.closedSpace) throw spaceClosed();
    for (const key of requiredKeys) if (!access.permissions.includes(key)) throw forbidden();
  }
  return { document: access.document, space: access.space, permissions: access.legacyPermissions, isOwner: access.isOwner, access };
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

/**
 * Belgenin fiziksel depolama tüketimi. Metadata/revizyon sürümleri aynı storagePath'i paylaşabildiği için
 * sürüm boyutlarını doğrudan toplamak kotayı yapay olarak büyütür; her fiziksel nesne yalnız bir kez sayılır.
 */
export async function physicalDocumentBytes(documentId: string): Promise<bigint> {
  const versions = await prisma.documentVersion.findMany({
    where: { documentId },
    select: { storagePath: true, size: true },
  });
  const objects = new Map<string, bigint>();
  for (const version of versions) {
    const previous = objects.get(version.storagePath);
    if (previous === undefined || version.size > previous) objects.set(version.storagePath, version.size);
  }
  return [...objects.values()].reduce((total, size) => total + size, 0n);
}

/** Alan kullanımını kota ve negatif sayaç sınırları içinde tek SQL ifadesiyle atomik değiştirir. */
export async function adjustSpaceUsage(tx: Prisma.TransactionClient, spaceId: string, delta: bigint): Promise<void> {
  if (delta === 0n) return;
  // Admission and commit share the space lock. Other durable DMS reservations cannot be consumed
  // by this writer; its own receipt has already transitioned to COMMITTED in the same transaction.
  await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SharedSpace" WHERE "id" = ${spaceId}::uuid FOR UPDATE`);
  const reserved = await reservedStorageBytes(tx, spaceId);
  const changed = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE "SharedSpace"
       SET "usedBytes" = "usedBytes" + ${delta}
     WHERE "id" = ${spaceId}::uuid
       AND "usedBytes" + ${delta} >= 0
       AND "usedBytes" + ${delta} + ${reserved} <= "quotaBytes"
    RETURNING "id"
  `);
  if (changed.length) return;
  const space = await tx.sharedSpace.findUnique({ where: { id: spaceId }, select: { id: true } });
  if (!space) throw new AppError(404, "SPACE_NOT_FOUND", "Ortak alan bulunamadı.");
  if (delta > 0n) throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Ortak alanın kullanılabilir alanı yetersiz.");
  throw new AppError(409, "SPACE_USAGE_INCONSISTENT", "Ortak alan kullanım sayacı fiziksel dosya miktarıyla tutarlı değil.");
}

/** İki alanı sabit kimlik sırasında kilitleyerek byte kullanımını deadlock ve kota aşımı olmadan taşır. */
export async function transferSpaceUsage(tx: Prisma.TransactionClient, sourceSpaceId: string, targetSpaceId: string, bytes: bigint): Promise<void> {
  if (bytes === 0n || sourceSpaceId === targetSpaceId) return;
  const ids = [sourceSpaceId, targetSpaceId].sort();
  const spaces = await tx.$queryRaw<Array<{ id: string; usedBytes: bigint; quotaBytes: bigint }>>(Prisma.sql`
    SELECT "id", "usedBytes", "quotaBytes"
      FROM "SharedSpace"
     WHERE "id" IN (${ids[0]}::uuid, ${ids[1]}::uuid)
     ORDER BY "id"
     FOR UPDATE
  `);
  const source = spaces.find((space) => space.id === sourceSpaceId);
  const target = spaces.find((space) => space.id === targetSpaceId);
  if (!source || !target) throw new AppError(404, "SPACE_NOT_FOUND", "Kaynak veya hedef ortak alan bulunamadı.");
  if (source.usedBytes < bytes) throw new AppError(409, "SPACE_USAGE_INCONSISTENT", "Kaynak alan kullanım sayacı fiziksel dosya miktarıyla tutarlı değil.");
  if (target.usedBytes + bytes + await reservedStorageBytes(tx, targetSpaceId) > target.quotaBytes) throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Hedef alanın kullanılabilir alanı yetersiz.");
  await tx.sharedSpace.update({ where: { id: sourceSpaceId }, data: { usedBytes: { decrement: bytes } } });
  await tx.sharedSpace.update({ where: { id: targetSpaceId }, data: { usedBytes: { increment: bytes } } });
}

/** Alan düzeyinde belge oluşturma bağlamı: henüz belge yokken kullanıcının kendi belgesi gibi değerlendirilir. */
export function spaceCreateContext(space: SharedSpace, subject: SubjectDetails, userId: string): DocumentContext {
  const template = { id: "", spaceId: space.id, createdById: userId, assigneeId: null, status: "DRAFT", confidentiality: "INTERNAL", unitId: space.unitId, hold: false, deletedAt: null } as unknown as Document;
  return documentContext(template, space, subject.units);
}

export { listDocuments, documentStats } from "./document-search.js";

export { listIntakeDocuments, pendingJobs } from "./document-queues.js";

function documentFields(metadata: DocumentMetadata, number: string) {
  return {
    title: metadata.title,
    number,
    externalNumber: metadata.externalNumber,
    externalIssuer: metadata.externalIssuer,
    codeDepartment: metadata.codeDepartment,
    type: metadata.type,
    typeSchemaId: metadata.typeSchemaId ?? null,
    dynamicMetadata: metadata.dynamicMetadata ?? {},
    project: metadata.project,
    company: metadata.company,
    companySnapshot: metadata.companySnapshot ?? Prisma.JsonNull,
    documentDate: metadata.documentDate,
    expiry: metadata.expiry,
    confidentiality: metadata.confidentiality,
    tags: metadata.tags,
    notes: metadata.notes,
  };
}

function metadataJson(metadata: DocumentMetadata, number: string, codeSchemaId: string | null): Prisma.InputJsonValue {
  return Object.fromEntries(Object.entries({ ...metadata, number, codeSchemaId }).filter(([key]) => key !== "numberReason" && key !== "numberSchemaId")) as Prisma.InputJsonValue;
}

function numberConflict(): AppError {
  return new AppError(409, "DOCUMENT_NUMBER_EXISTS", "Bu belge numarası bu ortak alanda kullanılıyor veya kayıt başka bir işlemle değişti.", { fields: { number: ["Bu belge numarası aynı ortak alanda başka bir belgeye ait."] } });
}

type CreateDocumentInput = {
  request: FastifyRequest;
  userId: string;
  space: SharedSpace;
  file: ValidatedDocumentFile;
  metadata: DocumentMetadata;
  documentId?: string;
  linkVersion?: (tx: Prisma.TransactionClient, versionId: string) => Promise<void>;
  generation?: { templateVersionId: string; fingerprint: string; render: (number: string) => ValidatedDocumentFile };
  source?: "UPLOAD" | "GMAIL";
  intakeNote?: string;
  actorRole?: string | null;
  scanner: MalwareScanner;
};

type CreateDocumentResult = {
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
export async function createDocument(storage: DocumentStorage, input: CreateDocumentInput, generated?: { tx: Prisma.TransactionClient; issued: IssuedNumber; onOperation: (operation: StorageOperation) => void }): Promise<CreateDocumentResult> {
  const { request, userId, space, file } = input;
  const mountPoint = requireMountPoint(space);
  const documentId = input.documentId ?? randomUUID();

  if (input.documentId) {
    const previous = await prisma.document.findUnique({
      where: { id: documentId },
      include: { versions: { where: { sequence: 1 }, take: 1 } },
    });
    if (previous) {
      const first = previous.versions[0];
      if (previous.spaceId !== space.id || previous.createdById !== userId || (input.generation ? first?.generationHash !== input.generation.fingerprint || first.generatedFromId !== input.generation.templateVersionId : first?.sha256 !== file.sha256)) {
        throw new AppError(409, "UPLOAD_ID_CONFLICT", "Yükleme kimliği farklı bir dosya için kullanılmış.");
      }
      const link = input.linkVersion;
      if (link) {
        if (generated) await link(generated.tx, first.id);
        else await prisma.$transaction(tx => link(tx, first.id));
      }
      return { id: previous.id, versionId: first.id, duplicate: null, replayed: true };
    }
  }

  if (input.generation && !generated) {
    let intent: StorageOperation | undefined;
    try {
      return await prisma.$transaction(async (tx) => {
        // A repeated generation request must not reserve a second number, even when requests overlap.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`dms-generate:${documentId}`}, 0))`;
        const existing = await tx.document.findUnique({ where: { id: documentId }, include: { versions: { where: { sequence: 1 }, take: 1 } } });
        if (existing) {
          const first = existing.versions[0];
          if (existing.spaceId !== space.id || existing.createdById !== userId || first?.generationHash !== input.generation!.fingerprint || first.generatedFromId !== input.generation!.templateVersionId) throw new AppError(409, "UPLOAD_ID_CONFLICT", "İşlem kimliği başka bir belge için kullanılmış.");
          await input.linkVersion?.(tx, first.id);
          return { id: existing.id, versionId: first.id, duplicate: null, replayed: true };
        }
        const template = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT v."id" FROM "DocumentTemplate" t JOIN "DocumentTemplateVersion" v ON v."templateId"=t."id"
          WHERE v."id"=${input.generation!.templateVersionId}::uuid AND t."active" AND t."currentVersion"=v."version" FOR SHARE OF t
        `;
        if (!template.length) throw new AppError(409, "DOCUMENT_TEMPLATE_CHANGED", "Şablon değişti veya kullanıma kapatıldı. Yeniden seçin.");
        const resolved = await resolveDocumentMetadata(input.metadata);
        await assertMetadataSchemaCurrent(tx, resolved);
        const issued = await issueDocumentNumber(tx, { metadata: resolved.metadata, documentId, userId, systemAdmin: request.auth?.role === "SYSTEM_ADMIN", spaceDepartment: space.department });
        const rendered = input.generation!.render(issued.number);
        return createDocument(storage, { ...input, documentId, file: rendered, metadata: { ...resolved.metadata, number: issued.number, codeDepartment: issued.department } }, { tx, issued, onOperation: (operation) => { intent = operation; } });
      }, { timeout: 120_000, maxWait: 10_000 });
    } catch (error) {
      // Recovery is requested AFTER the transaction releases journal locks.
      if (intent) await requestStorageRecovery(intent, error).catch((recoveryError) => request.log.error({ err: recoveryError, operationId: intent!.id }, "generated storage recovery pending"));
      throw error;
    }
  }

  const resolved = await resolveDocumentMetadata(input.metadata);
  const metadata = resolved.metadata;
  const scan = await input.scanner.assertClean(file.bytes);

  if (space.usedBytes + BigInt(file.size) > space.quotaBytes) {
    throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Ortak alanın kullanılabilir alanı yetersiz.");
  }

  const duplicate = await prisma.document.findFirst({
    where: { spaceId: space.id, deletedAt: null, currentVersion: { sha256: file.sha256 } },
    select: { id: true, title: true },
  });
  const versionId = randomUUID();
  const storagePath = documentStoragePath(documentId, versionId, file.filename);
  const operation = await beginStorageOperation({ kind: "PUT", documentId, actorId: userId, targetSpaceId: space.id, targetMount: mountPoint, storagePath, versionId, bytes: BigInt(file.size) });

  generated?.onOperation(operation);
  try {
    await storage.put(mountPoint, storagePath, file.bytes, file.mime);
    await markStorageWritten(operation);
    const persist = async (tx: Prisma.TransactionClient) => {
      await assertStorageOperationLease(tx, operation);
      await assertMetadataSchemaCurrent(tx, resolved);
      const issued = generated?.issued ?? await issueDocumentNumber(tx, { metadata, documentId, userId, systemAdmin: request.auth?.role === "SYSTEM_ADMIN", spaceDepartment: space.department });
      const number = issued.number;
      const numberedMetadata = { ...metadata, number, codeDepartment: issued.department };
      await tx.document.create({ data: { id: documentId, spaceId: space.id, ...documentFields(numberedMetadata, number), codeSchemaId: issued.schemaId, receivedAt: space.kind === "INTAKE" ? new Date() : null, createdById: userId } });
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
          generatedFromId: input.generation?.templateVersionId,
          generationHash: input.generation?.fingerprint,
          metadata: metadataJson(numberedMetadata, number, issued.schemaId),
          codeSchemaId: issued.schemaId,
          typeSchemaId: resolved.schema.id,
          malwareScan: "CLEAN",
          scanEngine: scan.engine,
          scannedAt: new Date(),
          createdById: userId,
        },
      });
      await tx.document.update({ where: { id: documentId }, data: { currentVersionId: versionId } });
      await input.linkVersion?.(tx, versionId);
      await tx.documentJob.create({ data: { versionId } });
      await completeStorageOperation(tx, operation);
      await adjustSpaceUsage(tx, space.id, BigInt(file.size));
      if (space.kind === "INTAKE") {
        await tx.intakeRecord.create({ data: { documentId, sourceSpaceId: space.id, source: input.source ?? "UPLOAD", status: "PENDING" } });
      }
      await createActivityAudit(auditEntry(request, {
          action: "DOCUMENT_CREATED",
          objectId: documentId,
          objectName: metadata.title,
          spaceId: space.id,
          userId,
          metadata: { storageOperationId: operation.id, number, numbering: { schemaId: issued.schemaId, kind: issued.kind, sequence: issued.sequence }, type: metadata.type, filename: file.filename, size: file.size, sha256: file.sha256, source: input.source ?? "UPLOAD", duplicateOf: duplicate?.id ?? null, confidentiality: metadata.confidentiality },
          reason: issued.reason || null,
          actorRole: input.actorRole ?? null,
          documentVersion: 1,
          nextStatus: "DRAFT",
        }), tx);
    };
    if (generated) await persist(generated.tx); else await prisma.$transaction(persist);
  } catch (error) {
    if (generated) throw error;
    await requestStorageRecovery(operation, error).catch((recoveryError) => request.log.error({ err: recoveryError, operationId: operation.id }, "storage recovery intent remains pending after journal update failure"));
    if (isUniqueViolation(error)) throw numberConflict();
    throw error;
  }
  return { id: documentId, versionId, duplicate, replayed: false };
}

type VersionContent =
  | { kind: "file"; file: ValidatedDocumentFile }
  | { kind: "copy"; source: DocumentVersion }
  | { kind: "generated"; bytes: Buffer; filename: string; mime: string; sha256: string; pages: ValidatedPage[]; processor: string };

type AppendVersionInput = {
  request: FastifyRequest;
  userId: string;
  document: DocumentWithVersion;
  space: SharedSpace;
  expectedRevision: number;
  content: VersionContent;
  metadata: DocumentMetadata;
  documentPatch?: { spaceId?: string; type?: string };
  audit: { action: string; metadata?: Prisma.InputJsonValue; actorRole?: string | null; reason?: string | null; onBehalfOfUserId?: string | null };
  /** Yeni sürümün belge durumu; verilmezse revizyondaki belge revizyonda kalır, diğerleri taslağa döner. */
  nextStatus?: DocumentStatusValue;
  /** Yönetilen belgede onaylı sürüm doğrudan değiştirilemez; yalnız revizyon işlemi bu kilidi açar. */
  allowApproved?: boolean;
  governed?: boolean;
  scanner?: MalwareScanner;
  /** Intake MOVE owns the physical operation; its copy-version/domain commit consumes this receipt. */
  storageOperation?: StorageOperation;
  extend?: (tx: Prisma.TransactionClient, versionId: string) => Promise<void>;
};

const lockedStatuses: readonly string[] = [...pendingStatuses, "ARCHIVED", "CANCELLED"];

/**
 * Belgeye yeni sürüm ekler. Üstveri değişikliği ve geri alma önceki dosyayı paylaşır (yeniden yükleme yok);
 * yeni dosya/üretilmiş içerik önce Nextcloud'a yazılır. Belge satırı iyimser sürüm numarasıyla
 * (`revision`) güncellenir; eşzamanlı yazma 409 ile reddedilir. Onaylı sürüm hiçbir zaman değiştirilmez: yeni sürüm
 * eklenir, önceki sürüm `releasedVersionId` olarak korunur.
 */
export async function appendVersion(storage: DocumentStorage, input: AppendVersionInput): Promise<{ versionId: string; sequence: number }> {
  const { request, userId, document, space, expectedRevision, content } = input;
  const mountPoint = requireMountPoint(space);
  if (lockedStatuses.includes(document.status)) {
    throw new AppError(409, "DOCUMENT_LOCKED", "İş akışında bekleyen, iptal edilmiş veya arşivdeki belge değiştirilemez.");
  }
  if (document.status === "APPROVED" && input.governed && !input.allowApproved) {
    throw new AppError(409, "DOCUMENT_APPROVED_LOCKED", "Onaylı belge değiştirilemez. Değişiklik için revizyon oluşturun.");
  }
  if (expectedRevision !== document.revision) {
    throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyip tekrar deneyin.");
  }
  const resolved = await resolveDocumentMetadata(input.metadata, {
    existing: document,
    historicalSchemaId: content.kind === "copy" && content.source.documentId === document.id ? content.source.typeSchemaId : undefined,
  });
  const metadata = resolved.metadata;
  const nextStatus: DocumentStatusValue = input.nextStatus ?? (document.status === "IN_REVISION" ? "IN_REVISION" : "DRAFT");
  const versionId = randomUUID();
  const uploaded = content.kind === "file"
    ? { bytes: content.file.bytes, filename: content.file.filename, mime: content.file.mime, sha256: content.file.sha256 }
    : content.kind === "generated"
      ? { bytes: content.bytes, filename: content.filename, mime: content.mime, sha256: content.sha256 }
      : null;
  if (uploaded && !input.scanner) {
    throw new AppError(503, "MALWARE_SCANNER_UNAVAILABLE", "Zararlı içerik tarama servisi olmadan dosya sürümü kabul edilemez.");
  }
  const scan = uploaded ? await input.scanner!.assertClean(uploaded.bytes) : null;
  const storagePath = uploaded ? documentStoragePath(document.id, versionId, uploaded.filename) : content.kind === "copy" ? content.source.storagePath : "";
  let operation = input.storageOperation;
  if (uploaded) {
    if (space.usedBytes + BigInt(uploaded.bytes.length) > space.quotaBytes) {
      throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Ortak alanın kullanılabilir alanı yetersiz.");
    }
    operation = await beginStorageOperation({ kind: "PUT", documentId: document.id, actorId: userId, targetSpaceId: space.id, targetMount: mountPoint, storagePath, versionId, bytes: BigInt(uploaded.bytes.length), expectedRevision });
  }

  try {
    if (uploaded) {
      await storage.put(mountPoint, storagePath, uploaded.bytes, uploaded.mime);
      await markStorageWritten(operation!);
    }
    const sequence = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Document" WHERE "id" = ${document.id}::uuid FOR UPDATE`);
      await assertNoActiveStorageOperation(tx, document.id, operation?.id);
      if (operation) await assertStorageOperationLease(tx, operation);
      await assertMetadataSchemaCurrent(tx, resolved);
      const issued = await issueDocumentNumber(tx, {
        metadata, documentId: document.id, userId, systemAdmin: request.auth?.role === "SYSTEM_ADMIN", spaceDepartment: space.department, existing: document,
        historicalNumber: content.kind === "copy" && content.source.documentId === document.id ? (content.source.metadata as { number?: string }).number : undefined,
      });
      const number = issued.number;
      const numberedMetadata = { ...metadata, number, codeDepartment: issued.department };
      // Belge satırını önce iyimser revision ile güncellemek PostgreSQL satır kilidini alır. Böylece aynı
      // revision'dan başlayan iki istek aynı sequence'i üretemez; kaybeden istek kontrollü 409 alır.
      const updated = await tx.document.updateMany({
        where: { id: document.id, revision: expectedRevision },
        data: {
          ...documentFields(numberedMetadata, number),
          codeSchemaId: issued.schemaId,
          ...(input.documentPatch?.type ? { type: input.documentPatch.type } : {}),
          ...(input.documentPatch?.spaceId ? { spaceId: input.documentPatch.spaceId } : {}),
          status: nextStatus,
          workflowStep: 0,
          revision: { increment: 1 },
        },
      });
      if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
      await tx.documentTaskBatch.updateMany({ where: { documentId: document.id, status: "OPEN" }, data: { status: "CANCELLED", completedAt: new Date() } });
      const latest = await tx.documentVersion.aggregate({ where: { documentId: document.id }, _max: { sequence: true } });
      const nextSequence = (latest._max.sequence ?? 0) + 1;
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
          metadata: metadataJson(numberedMetadata, number, issued.schemaId),
          codeSchemaId: issued.schemaId,
          typeSchemaId: resolved.schema.id,
          pageCount: content.kind === "generated" ? content.pages.length : source?.pageCount ?? 0,
          processing: content.kind === "generated" ? "READY" : source ? source.processing : "QUEUED",
          processor: content.kind === "generated" ? content.processor : source?.processor ?? "",
          malwareScan: content.kind === "copy" ? source!.malwareScan : "CLEAN",
          scanEngine: content.kind === "copy" ? source!.scanEngine : scan!.engine,
          scannedAt: content.kind === "copy" ? source!.scannedAt : new Date(),
          createdById: userId,
        },
      });
      await tx.document.update({ where: { id: document.id }, data: { currentVersionId: versionId } });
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
      if (operation) await completeStorageOperation(tx, operation);
      if (uploaded) {
        await adjustSpaceUsage(tx, space.id, BigInt(uploaded.bytes.length));
      }
      await createActivityAudit(auditEntry(request, {
          action: input.audit.action,
          objectId: document.id,
          objectName: metadata.title,
          spaceId: input.documentPatch?.spaceId ?? space.id,
          userId,
          metadata: { ...(input.audit.metadata && typeof input.audit.metadata === "object" && !Array.isArray(input.audit.metadata) ? input.audit.metadata : {}), ...(operation ? { storageOperationId: operation.id } : {}), sequence: nextSequence, versionId, typeSchemaId: resolved.schema.id, numbering: { schemaId: issued.schemaId, kind: issued.kind, sequence: issued.sequence }, changes: metadataAuditDiff(documentMetadataOf(document), numberedMetadata), dynamicChanges: dynamicMetadataAuditDiff(document.dynamicMetadata, metadata.dynamicMetadata, resolved.fields, resolved.previousFields) },
          actorRole: input.audit.actorRole ?? null,
          documentVersion: nextSequence,
          previousStatus: document.status,
          nextStatus,
          reason: input.audit.reason ?? (issued.reason || null),
          onBehalfOfUserId: input.audit.onBehalfOfUserId ?? null,
        }), tx);
      if (input.extend) await input.extend(tx, versionId);
      // READY metadata copies do not get a processing job. Their current snapshot still needs
      // its own routing event; never enqueue a second intake event after a MOVE to SHARED.
      const finalDocument = await tx.document.findUniqueOrThrow({ where: { id: document.id }, select: { spaceId: true, status: true } });
      const finalSpace = await tx.sharedSpace.findUniqueOrThrow({ where: { id: finalDocument.spaceId }, select: { kind: true } });
      const ready = content.kind === "generated" || (source?.processing === "READY" && source.malwareScan === "CLEAN");
      if (finalSpace.kind === "INTAKE" && finalDocument.status === "DRAFT" && ready) {
        await tx.dmsOutbox.upsert({ where: { uniqueKey: `intake-process:${versionId}` }, update: {},
          create: { eventName: "INTAKE_PROCESSING_COMPLETED", uniqueKey: `intake-process:${versionId}`, payload: { documentId: document.id, versionId, actorId: userId } } });
      }
      return nextSequence;
    });
    return { versionId, sequence };
  } catch (error) {
    if (operation) await requestStorageRecovery(operation, error).catch((recoveryError) => request.log.error({ err: recoveryError, operationId: operation.id }, "storage recovery intent remains pending after journal update failure"));
    if (isUniqueViolation(error)) throw numberConflict();
    throw error;
  }
}

/**
 * Revizyon: onaylı belge için mevcut dosyadan yeni sürüm açılır; onaylı sürüm değiştirilmez ve `releasedVersionId`
 * olarak korunur. Yönetilen belge "Revizyonda" durumuna geçer ve iş akışı yeniden başlar; birimsiz alanlarda taslağa döner.
 */
export async function reviseDocument(storage: DocumentStorage, request: FastifyRequest, access: DocumentAccess, expectedRevision: number, reason: string): Promise<{ versionId: string; sequence: number; status: DocumentStatusValue }> {
  const { document, space, subject } = access;
  if (!document.currentVersion) throw new AppError(409, "DOCUMENT_VERSION_MISSING", "Belgenin güncel sürümü bulunamadı.");
  const nextStatus: DocumentStatusValue = access.context.governed ? "IN_REVISION" : "DRAFT";
  const actorRole = describeGrant(access.grant);
  const onBehalfOfUserId = access.grant?.onBehalfOf?.userId ?? null;
  const result = await appendVersion(storage, {
    request,
    userId: subject.userId,
    document,
    space,
    expectedRevision,
    content: { kind: "copy", source: document.currentVersion },
    metadata: documentMetadataOf(document),
    audit: { action: "DOCUMENT_REVISION_STARTED", metadata: { reason: reason || undefined, releasedVersionId: document.releasedVersionId }, actorRole, reason, onBehalfOfUserId },
    nextStatus,
    allowApproved: true,
    governed: access.context.governed,
    extend: async (tx, versionId) => {
      await tx.documentDecision.create({ data: { documentId: document.id, versionId, action: "REVISE", reason: reason.trim(), actorId: subject.userId, onBehalfOfUserId, fromStatus: document.status, toStatus: nextStatus } });
    },
  });
  return { ...result, status: nextStatus };
}

function documentMetadataOf(document: Document): DocumentMetadata {
  return metadataFromDocument(document);
}

/** Taslak silme: yalnız iş akışına hiç girmemiş taslaklar yumuşak silinir; dosya ve sürüm kayıtları korunur. */
export async function deleteDraft(request: FastifyRequest, access: DocumentAccess, expectedRevision: number): Promise<void> {
  const { document, subject } = access;
  if (expectedRevision !== document.revision) throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Yenileyin.");
  const decisions = await prisma.documentDecision.count({ where: { documentId: document.id } });
  if (decisions > 0) throw new AppError(409, "DOCUMENT_IN_WORKFLOW", "İş akışına girmiş belge silinemez; iptal edin.");
  await prisma.$transaction(async (tx) => {
    const updated = await tx.document.updateMany({ where: { id: document.id, revision: expectedRevision, deletedAt: null }, data: { deletedAt: new Date(), revision: { increment: 1 } } });
    if (!updated.count) throw new AppError(409, "DOCUMENT_CHANGED", "Belge başka bir işlemle değişti.");
    await createActivityAudit(auditEntry(request, {
        action: "DOCUMENT_DELETED",
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId: subject.userId,
        metadata: { softDelete: true, number: document.number },
        actorRole: describeGrant(access.grant),
        documentVersion: document.currentVersion?.sequence ?? null,
        previousStatus: document.status,
        nextStatus: "DELETED",
      }), tx);
  });
}

/** Görüş ve notlar: belge akışının her aşamasında eklenebilir; iptal ve arşivde de okunur ama eklenmez. */
export async function addComment(request: FastifyRequest, access: DocumentAccess, body: string, kind: "NOTE" | "OPINION"): Promise<{ id: string }> {
  const { document, subject } = access;
  if (document.status === "ARCHIVED" || document.status === "CANCELLED") throw new AppError(409, "DOCUMENT_CLOSED", "Arşivdeki veya iptal edilmiş belgeye görüş eklenemez.");
  const trimmed = body.trim();
  if (!trimmed) throw new AppError(400, "COMMENT_EMPTY", "Görüş metni boş olamaz.");
  const comment = await prisma.$transaction(async (tx) => {
    const created = await tx.documentComment.create({ data: { documentId: document.id, versionId: document.currentVersionId, authorId: subject.userId, kind, body: trimmed.slice(0, 4000) } });
    await createActivityAudit(auditEntry(request, {
        action: kind === "OPINION" ? "DOCUMENT_OPINION_ADDED" : "DOCUMENT_COMMENT_ADDED",
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId: subject.userId,
        metadata: { commentId: created.id, kind },
        actorRole: describeGrant(access.grant),
        documentVersion: document.currentVersion?.sequence ?? null,
        previousStatus: document.status,
        nextStatus: document.status,
        reason: trimmed.slice(0, 1000),
      }), tx);
    return created;
  });
  return { id: comment.id };
}

export async function listComments(documentId: string) {
  return prisma.documentComment.findMany({
    where: { documentId },
    orderBy: { createdAt: "desc" },
    take: 200,
    include: { author: { select: { id: true, displayName: true } }, version: { select: { sequence: true } } },
  });
}

export async function listGrants(documentId: string) {
  return prisma.documentAccessGrant.findMany({
    where: { documentId, revokedAt: null },
    orderBy: { createdAt: "desc" },
    include: { user: { select: { id: true, username: true, displayName: true } }, grantedBy: { select: { id: true, displayName: true } } },
  });
}

/** Belge bazlı özel erişim: yalnız document.manage_access sahibi verir; gizlilik yetkisi belgenin seviyesiyle sınırlıdır. */
export async function addGrant(request: FastifyRequest, access: DocumentAccess, input: { userId: string; permissions: PermissionKey[]; clearance: number; expiresAt: Date | null; reason: string }) {
  const { document, subject } = access;
  const target = await prisma.user.findFirst({ where: { id: input.userId, status: "ACTIVE" }, select: { id: true, displayName: true } });
  if (!target) throw new AppError(404, "USER_NOT_FOUND", "Etkin kullanıcı bulunamadı.");
  if (target.id === subject.userId) throw new AppError(422, "SELF_GRANT", "Kendinize belge erişimi veremezsiniz.");
  return prisma.$transaction(async (tx) => {
    await tx.documentAccessGrant.updateMany({ where: { documentId: document.id, userId: target.id, revokedAt: null }, data: { revokedAt: new Date() } });
    const created = await tx.documentAccessGrant.create({ data: { documentId: document.id, userId: target.id, permissions: input.permissions, clearance: input.clearance, expiresAt: input.expiresAt, reason: input.reason, grantedById: subject.userId } });
    await createActivityAudit(auditEntry(request, {
        action: "DOCUMENT_ACCESS_GRANTED",
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId: subject.userId,
        metadata: { grantId: created.id, targetUserId: target.id, targetUserName: target.displayName, permissions: input.permissions, clearance: input.clearance, expiresAt: input.expiresAt?.toISOString() ?? null },
        actorRole: describeGrant(access.grant),
        documentVersion: document.currentVersion?.sequence ?? null,
        reason: input.reason,
      }), tx);
    return created;
  });
}

export async function revokeGrant(request: FastifyRequest, access: DocumentAccess, grantId: string): Promise<void> {
  const { document, subject } = access;
  const grant = await prisma.documentAccessGrant.findFirst({ where: { id: grantId, documentId: document.id, revokedAt: null }, include: { user: { select: { id: true, displayName: true } } } });
  if (!grant) throw new AppError(404, "GRANT_NOT_FOUND", "Erişim kaydı bulunamadı.");
  await prisma.$transaction(async (tx) => {
    await tx.documentAccessGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } });
    await createActivityAudit(auditEntry(request, {
        action: "DOCUMENT_ACCESS_REVOKED",
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId: subject.userId,
        metadata: { grantId: grant.id, targetUserId: grant.user.id, targetUserName: grant.user.displayName },
        actorRole: describeGrant(access.grant),
        documentVersion: document.currentVersion?.sequence ?? null,
      }), tx);
  });
}

type ProcessingInput = { pages: ValidatedPage[]; processor: string } | { error: string };

/**
 * Tarayıcıda çıkarılan metni kalıcılaştırır. Sayfa ekleme idempotenttir; yarıda kalan istek güvenle
 * yinelenebilir. Hazır sürüm ikinci kez işlenmez.
 */
export async function recordProcessing(request: FastifyRequest, userId: string, access: { document: Document }, version: DocumentVersion, input: ProcessingInput): Promise<{ alreadyProcessed: boolean; pages: number }> {
  return prisma.$transaction(async (tx) => {
    await tx.documentJob.upsert({ where: { versionId: version.id }, create: { versionId: version.id }, update: {} });
    await tx.$queryRaw`SELECT "id" FROM "DocumentJob" WHERE "versionId" = ${version.id}::uuid FOR UPDATE`;
    const job = await tx.documentJob.findUniqueOrThrow({ where: { versionId: version.id } });
    const fresh = await tx.documentVersion.findUniqueOrThrow({ where: { id: version.id } });
    if (fresh.processing === "READY") return { alreadyProcessed: true, pages: fresh.pageCount };
    if (job.leaseUntil && job.leaseUntil > new Date()) throw new AppError(409, "SERVER_PROCESSING_REQUIRED", "Belge sunucuda işleniyor.");
    if (fresh.malwareScan !== "CLEAN") throw new AppError(423, "DOCUMENT_QUARANTINED", "Belge güvenlik taraması tamamlanmadı.");
    const failed = "error" in input;
    const error = failed ? input.error.slice(0, 300) : "";
    const processor = failed ? "" : input.processor.slice(0, 100);
    const rows = failed ? [] : input.pages.map((page) => ({ ...page, versionId: version.id, searchText: normalizeSearchText(page.text) }));
    if (!failed) {
      await tx.documentPage.deleteMany({ where: { versionId: version.id } });
      for (let index = 0; index < rows.length; index += 200) await tx.documentPage.createMany({ data: rows.slice(index, index + 200) });
    }
    await tx.documentVersion.update({ where: { id: version.id }, data: {
      processing: failed ? "FAILED" : "READY", error, ...(!failed ? { pageCount: rows.length, processor } : {}),
    } });
    await tx.documentJob.update({ where: { id: job.id }, data: { status: failed ? "FAILED" : "READY", error, attempts: { increment: 1 }, leaseToken: null, leaseUntil: null } });
    if (failed) await enqueueProcessingFailureNotification(tx, job.id, version.id, job.attempts + 1);
    await createActivityAudit(auditEntry(request, {
      action: failed ? "DOCUMENT_PROCESSING_FAILED" : "DOCUMENT_PROCESSED", objectId: access.document.id,
      objectName: access.document.title, spaceId: access.document.spaceId, userId, outcome: failed ? "FAILED" : "SUCCESS",
      metadata: failed ? { versionId: version.id, error } : { versionId: version.id, pages: rows.length, processor }, documentVersion: fresh.sequence,
    }), tx);
    return { alreadyProcessed: false, pages: rows.length };
  });
}
