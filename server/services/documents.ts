import { randomUUID } from "node:crypto";
import { Prisma, type Document, type DocumentVersion, type SharedSpace } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";
import { pendingStatuses, type DocumentStatusValue, type PermissionKey } from "../access/catalog.js";
import { documentContext, loadDocumentAccess, type DocumentAccess, type DocumentWithVersion } from "../access/guard.js";
import { canSee, findGrant, type DocumentContext } from "../access/policy.js";
import { describeGrant, legacyGrants, loadSubject, type SubjectDetails } from "../access/subject.js";
import { metadataAuditDiff, metadataFromDocument, normalizeSearchText, type DocumentMetadata, type ValidatedPage } from "../dms/domain.js";
import { dynamicMetadataAuditDiff } from "../dms/dynamic-metadata.js";
import type { ValidatedDocumentFile } from "../dms/files.js";
import { hasTrustedScanEvidence, type MalwareScanner } from "../dms/malware.js";
import { documentStoragePath, type DocumentStorage } from "../dms/storage.js";
import { AppError, forbidden } from "../lib/errors.js";
import { Permission } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import { auditEntry } from "./audit.js";
import { assertMetadataSchemaCurrent, resolveDocumentMetadata } from "./document-types.js";
import { issueDocumentNumber } from "./document-codes.js";

export { auditEntry } from "./audit.js";
export type { DocumentAccess, DocumentWithVersion } from "../access/guard.js";

type SpaceAccessEntry = {
  id: string;
  name: string;
  kind: SharedSpace["kind"];
  department: string | null;
  unitId: string | null;
  visibility: SharedSpace["visibility"];
  ownerId: string;
  closedAt: Date | null;
  nextcloudMountPoint: string | null;
  memberPermissions: number | null;
};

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
  const changed = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE "SharedSpace"
       SET "usedBytes" = "usedBytes" + ${delta}
     WHERE "id" = ${spaceId}::uuid
       AND "usedBytes" + ${delta} >= 0
       AND "usedBytes" + ${delta} <= "quotaBytes"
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
  if (target.usedBytes + bytes > target.quotaBytes) throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Hedef alanın kullanılabilir alanı yetersiz.");
  await tx.sharedSpace.update({ where: { id: sourceSpaceId }, data: { usedBytes: { decrement: bytes } } });
  await tx.sharedSpace.update({ where: { id: targetSpaceId }, data: { usedBytes: { increment: bytes } } });
}

/** Alan düzeyinde belge oluşturma bağlamı: henüz belge yokken kullanıcının kendi belgesi gibi değerlendirilir. */
export function spaceCreateContext(space: SharedSpace, subject: SubjectDetails, userId: string): DocumentContext {
  const template = { id: "", spaceId: space.id, createdById: userId, assigneeId: null, status: "DRAFT", confidentiality: "INTERNAL", unitId: space.unitId, hold: false, deletedAt: null } as unknown as Document;
  return documentContext(template, space, subject.units);
}

/**
 * Kullanıcının görebildiği belge evreni: eski alan erişimi (sahip/üye/şirket içi) + rol atamasıyla erişilen birimlerin
 * alanları + kendisinin oluşturduğu/kendisine atanan belgeler. Her belge ayrıca gizlilik ve kapsam süzgecinden geçer.
 */
async function visibleDocuments(userId: string, where: Prisma.DocumentWhereInput = {}, take = 2000) {
  const subject = await loadSubject(userId);
  const unitScoped = subject.grants.some((grant) => grant.permission === "document.view" && ["TEAM", "UNIT", "UNITS", "ORGANIZATION"].includes(grant.scope));
  const orgWide = subject.grants.some((grant) => grant.permission === "document.view" && grant.scope === "ORGANIZATION");
  const unitIds = subject.unitIds.filter((id): id is string => id !== null);
  const spaces = await prisma.sharedSpace.findMany({
    where: {
      deletedAt: null,
      OR: [
        { ownerId: userId },
        { provisioningStatus: "ACTIVE", closedAt: null, visibility: "COMPANY_PUBLIC" },
        { provisioningStatus: "ACTIVE", closedAt: null, members: { some: { userId } } },
        ...(orgWide ? [{ provisioningStatus: "ACTIVE" as const, closedAt: null }] : []),
        ...(unitScoped && (subject.organizationWide || unitIds.length) ? [{ provisioningStatus: "ACTIVE" as const, closedAt: null, unitId: subject.organizationWide ? { not: null } : { in: unitIds } }] : []),
      ],
    },
    include: { members: { where: { userId }, select: { permissions: true } } },
  });
  const spaceMap = new Map<string, SpaceAccessEntry>(spaces.map((space) => [space.id, {
    id: space.id,
    name: space.name,
    kind: space.kind,
    department: space.department,
    unitId: space.unitId,
    visibility: space.visibility,
    ownerId: space.ownerId,
    closedAt: space.closedAt,
    nextcloudMountPoint: space.nextcloudMountPoint,
    memberPermissions: space.members[0]?.permissions ?? null,
  }]));
  subject.grants.push(...legacyGrants(userId, spaceMap.values()));
  const spaceIds = [...spaceMap.keys()];
  const rows = await prisma.document.findMany({
    where: {
      deletedAt: null,
      ...where,
      OR: [{ spaceId: { in: spaceIds } }, { createdById: userId }, { assigneeId: userId }],
    },
    include: {
      currentVersion: { select: { id: true, filename: true, mime: true, size: true, pageCount: true, processing: true, error: true, malwareScan: true, scanEngine: true } },
      space: true,
      assignee: { select: { id: true, displayName: true } },
    },
    orderBy: { updatedAt: "desc" },
    take,
  });
  const visible = rows.filter((row) => {
    if (row.space.deletedAt || row.space.provisioningStatus !== "ACTIVE") return false;
    return canSee(subject, documentContext(row, row.space, subject.units)).allowed;
  });
  return { subject, spaces: spaceMap, rows: visible };
}

type DocumentListQuery = { space?: string; status?: string; queue?: "pending" | "mine"; type?: string; q?: string; page: number };

const pageSize = 30;

/**
 * Üstveri ve içerik araması. Sonuçlar yalnız görülebilen belgelerle sınırlıdır; sayfa metni yalnız bu belgelerin
 * güncel sürümlerinde aranır. `status` virgülle ayrılmış birden çok durum alabilir; `queue=pending` iş akışında
 * bekleyenleri, `queue=mine` kullanıcıya atananları listeler. Arşiv ve iptal edilenler yalnız açıkça istenince gelir.
 */
export async function listDocuments(userId: string, query: DocumentListQuery, config: Pick<AppConfig, "NODE_ENV">) {
  const statuses = (query.status ?? "").split(",").map((value) => value.trim()).filter(Boolean) as DocumentStatusValue[];
  const statusFilter: Prisma.DocumentWhereInput = query.queue === "pending"
    ? { status: { in: [...pendingStatuses] } }
    : statuses.length
      ? { status: { in: statuses } }
      : { status: { notIn: ["ARCHIVED", "CANCELLED"] } };
  const { rows } = await visibleDocuments(userId, {
    ...(query.space ? { spaceId: query.space } : {}),
    ...statusFilter,
    ...(query.queue === "mine" ? { assigneeId: userId } : {}),
    ...(query.type ? { type: query.type } : {}),
  });
  const normalizedQuery = normalizeSearchText((query.q ?? "").slice(0, 200)).trim();
  let matched = rows.map((row) => ({ ...row, matchPage: null as number | null, excerpt: null as string | null }));
  if (normalizedQuery) {
    const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
    const versionIds = rows.flatMap((row) => row.currentVersion?.processing === "READY" && hasTrustedScanEvidence(row.currentVersion, config) ? [row.currentVersion.id] : []);
    const hits = versionIds.length
      ? await prisma.documentPage.findMany({
        where: { searchText: { contains: normalizedQuery }, versionId: { in: versionIds } },
        select: { versionId: true, number: true, text: true },
        orderBy: [{ versionId: "asc" }, { number: "asc" }],
        take: 3000,
      })
      : [];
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
    documents: matched.slice((page - 1) * pageSize, page * pageSize).map(({ space, ...row }) => ({
      ...row,
      currentVersion: row.currentVersion ? { ...row.currentVersion, size: row.currentVersion.size.toString() } : null,
      space: { id: space.id, name: space.name, kind: space.kind, department: space.department },
      mine: row.assigneeId === userId,
    })),
    total,
    page,
    pages: pageCount,
  };
}

/**
 * Belge Kabul kuyruğu için görünür kayıtlar. Alan üyeliği yalnız aday evreni belirler; her belge ayrıca merkezi
 * RBAC/ABAC, gizlilik, DENY ve belge bazlı erişim kurallarından geçer. Böylece intake ekranı belge detay rotasının
 * uyguladığı güvenlik sınırını atlayamaz. Kalıcı sayfalama/SQL policy push-down, ölçek fazında bu sorgunun yerini alacak.
 */
export async function listIntakeDocuments(userId: string, spaceId: string, take = 100) {
  const { rows } = await visibleDocuments(userId, { spaceId }, 2000);
  const visibleIds = rows.map((row) => row.id);
  if (!visibleIds.length) return [];
  return prisma.document.findMany({
    where: { id: { in: visibleIds }, spaceId, deletedAt: null },
    include: {
      currentVersion: true,
      intakeRecord: { include: { targetSpace: { select: { id: true, name: true } } } },
    },
    orderBy: { createdAt: "asc" },
    take,
  });
}

export async function documentStats(userId: string) {
  const { rows } = await visibleDocuments(userId, {}, 5000);
  const today = new Date().toISOString().slice(0, 10);
  const horizon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  const active = rows.filter((row) => row.status !== "ARCHIVED" && row.status !== "CANCELLED");
  return {
    total: active.length,
    review: rows.filter((row) => (pendingStatuses as readonly string[]).includes(row.status)).length,
    assigned: rows.filter((row) => row.assigneeId === userId && row.status !== "ARCHIVED" && row.status !== "CANCELLED" && row.status !== "APPROVED").length,
    returned: rows.filter((row) => row.status === "RETURNED" || row.status === "REJECTED").length,
    pages: rows.reduce((sum, row) => sum + (row.currentVersion?.pageCount ?? 0), 0),
    bytes: rows.reduce((sum, row) => sum + (row.currentVersion?.size ?? 0n), 0n).toString(),
    expiring: active.filter((row) => row.expiry && row.expiry >= today && row.expiry <= horizon).length,
    pending: rows.filter((row) => row.currentVersion && row.currentVersion.processing !== "READY").length,
    archived: rows.filter((row) => row.status === "ARCHIVED").length,
    cancelled: rows.filter((row) => row.status === "CANCELLED").length,
  };
}

export async function pendingJobs(userId: string) {
  const { subject, rows } = await visibleDocuments(userId, {}, 5000);
  if (!rows.length) return [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const jobs = await prisma.documentJob.findMany({
    where: { status: { not: "READY" }, version: { documentId: { in: [...byId.keys()] } } },
    include: { version: { select: { id: true, filename: true, mime: true, sequence: true, document: { select: { id: true, title: true, spaceId: true, currentVersionId: true } } } } },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  return jobs.map((job) => {
    const row = byId.get(job.version.document.id)!;
    const context = documentContext(row, row.space, subject.units);
    return {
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
      canProcess: Boolean(findGrant(subject, context, "document.edit")) && !context.closedSpace,
    };
  });
}

/** JSON envanter: görülebilen belgeler, sürüm kimlikleri ve dosya özetleri. Depolama yolları dışarı verilmez. */
export async function exportManifest(userId: string) {
  const { spaces, rows } = await visibleDocuments(userId, {}, 5000);
  const documentIds = rows.map((row) => row.id);
  const documents = documentIds.length ? await prisma.document.findMany({ where: { id: { in: documentIds } }, orderBy: { createdAt: "asc" } }) : [];
  const versions = documentIds.length ? await prisma.documentVersion.findMany({ where: { documentId: { in: documentIds } }, orderBy: [{ documentId: "asc" }, { sequence: "asc" }] }) : [];
  const spaceIds = [...new Set(rows.map((row) => row.spaceId))];
  return {
    format: "buray-file-hub-document-manifest-v1",
    exportedAt: new Date().toISOString(),
    spaces: spaceIds.map((id) => {
      const known = spaces.get(id) ?? rows.find((row) => row.spaceId === id)?.space;
      return { id, name: known?.name ?? "", kind: known?.kind ?? "SHARED" };
    }),
    documents,
    versions: versions.map((version) => serializeVersion(version)),
  };
}

function documentFields(metadata: DocumentMetadata, number: string) {
  return {
    title: metadata.title,
    number,
    codeDepartment: metadata.codeDepartment,
    type: metadata.type,
    typeSchemaId: metadata.typeSchemaId ?? null,
    dynamicMetadata: metadata.dynamicMetadata ?? {},
    project: metadata.project,
    company: metadata.company,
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
export async function createDocument(storage: DocumentStorage, input: CreateDocumentInput): Promise<CreateDocumentResult> {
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
      if (previous.spaceId !== space.id || previous.createdById !== userId || first?.sha256 !== file.sha256) {
        throw new AppError(409, "UPLOAD_ID_CONFLICT", "Yükleme kimliği farklı bir dosya için kullanılmış.");
      }
      return { id: previous.id, versionId: first.id, duplicate: null, replayed: true };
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
  await storage.put(mountPoint, storagePath, file.bytes, file.mime);

  try {
    await prisma.$transaction(async (tx) => {
      await assertMetadataSchemaCurrent(tx, resolved);
      const issued = await issueDocumentNumber(tx, { metadata, documentId, userId, systemAdmin: request.auth?.role === "SYSTEM_ADMIN", spaceDepartment: space.department });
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
      await tx.documentJob.create({ data: { versionId } });
      await adjustSpaceUsage(tx, space.id, BigInt(file.size));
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
          metadata: { number, numbering: { schemaId: issued.schemaId, kind: issued.kind, sequence: issued.sequence }, type: metadata.type, filename: file.filename, size: file.size, sha256: file.sha256, source: input.source ?? "UPLOAD", duplicateOf: duplicate?.id ?? null, confidentiality: metadata.confidentiality },
          reason: issued.reason || null,
          actorRole: input.actorRole ?? null,
          documentVersion: 1,
          nextStatus: "DRAFT",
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
  if (uploaded) {
    if (space.usedBytes + BigInt(uploaded.bytes.length) > space.quotaBytes) {
      throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Ortak alanın kullanılabilir alanı yetersiz.");
    }
    await storage.put(mountPoint, storagePath, uploaded.bytes, uploaded.mime);
  }

  try {
    const sequence = await prisma.$transaction(async (tx) => {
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
      if (uploaded) {
        await adjustSpaceUsage(tx, space.id, BigInt(uploaded.bytes.length));
      }
      await tx.activityLog.create({
        data: auditEntry(request, {
          action: input.audit.action,
          objectId: document.id,
          objectName: metadata.title,
          spaceId: input.documentPatch?.spaceId ?? space.id,
          userId,
          metadata: { ...(input.audit.metadata && typeof input.audit.metadata === "object" && !Array.isArray(input.audit.metadata) ? input.audit.metadata : {}), sequence: nextSequence, versionId, typeSchemaId: resolved.schema.id, numbering: { schemaId: issued.schemaId, kind: issued.kind, sequence: issued.sequence }, changes: metadataAuditDiff(documentMetadataOf(document), numberedMetadata), dynamicChanges: dynamicMetadataAuditDiff(document.dynamicMetadata, metadata.dynamicMetadata, resolved.fields, resolved.previousFields) },
          actorRole: input.audit.actorRole ?? null,
          documentVersion: nextSequence,
          previousStatus: document.status,
          nextStatus,
          reason: input.audit.reason ?? (issued.reason || null),
          onBehalfOfUserId: input.audit.onBehalfOfUserId ?? null,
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
    await tx.activityLog.create({
      data: auditEntry(request, {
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
      }),
    });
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
    await tx.activityLog.create({
      data: auditEntry(request, {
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
      }),
    });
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
    await tx.activityLog.create({
      data: auditEntry(request, {
        action: "DOCUMENT_ACCESS_GRANTED",
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId: subject.userId,
        metadata: { grantId: created.id, targetUserId: target.id, targetUserName: target.displayName, permissions: input.permissions, clearance: input.clearance, expiresAt: input.expiresAt?.toISOString() ?? null },
        actorRole: describeGrant(access.grant),
        documentVersion: document.currentVersion?.sequence ?? null,
        reason: input.reason,
      }),
    });
    return created;
  });
}

export async function revokeGrant(request: FastifyRequest, access: DocumentAccess, grantId: string): Promise<void> {
  const { document, subject } = access;
  const grant = await prisma.documentAccessGrant.findFirst({ where: { id: grantId, documentId: document.id, revokedAt: null }, include: { user: { select: { id: true, displayName: true } } } });
  if (!grant) throw new AppError(404, "GRANT_NOT_FOUND", "Erişim kaydı bulunamadı.");
  await prisma.$transaction([
    prisma.documentAccessGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } }),
    prisma.activityLog.create({
      data: auditEntry(request, {
        action: "DOCUMENT_ACCESS_REVOKED",
        objectId: document.id,
        objectName: document.title,
        spaceId: document.spaceId,
        userId: subject.userId,
        metadata: { grantId: grant.id, targetUserId: grant.user.id, targetUserName: grant.user.displayName },
        actorRole: describeGrant(access.grant),
        documentVersion: document.currentVersion?.sequence ?? null,
      }),
    }),
  ]);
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
    await tx.activityLog.create({ data: auditEntry(request, {
      action: failed ? "DOCUMENT_PROCESSING_FAILED" : "DOCUMENT_PROCESSED", objectId: access.document.id,
      objectName: access.document.title, spaceId: access.document.spaceId, userId, outcome: failed ? "FAILED" : "SUCCESS",
      metadata: failed ? { versionId: version.id, error } : { versionId: version.id, pages: rows.length, processor }, documentVersion: fresh.sequence,
    }) });
    return { alreadyProcessed: false, pages: rows.length };
  });
}
