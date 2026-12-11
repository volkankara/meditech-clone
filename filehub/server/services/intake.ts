import { createActivityAudit } from "./audit.js";
import { createHash } from "node:crypto";
import { Prisma, type SharedSpace } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { confidentialityRank, confidentialPermissionThreshold } from "../access/catalog.js";
import type { AppConfig } from "../config.js";
import { classifyIntakeText, type IntakeClassification } from "../dms/ai-classification.js";
import { metadataFromDocument, parseDocumentMetadata } from "../dms/domain.js";
import { validateDocumentFile } from "../dms/files.js";
import { fetchGmailAttachments, gmailConfigured } from "../dms/gmail.js";
import { externalServicePolicy, gmailConfigFrom } from "../dms/external-services.js";
import { assertScannedVersion, MalwareScanner } from "../dms/malware.js";
import type { DocumentStorage } from "../dms/storage.js";
import { AppError } from "../lib/errors.js";
import { hasPermission, Permission, RolePermissions } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { getSpaceAccess } from "./access.js";
import type { AuditRequestContext } from "./audit.js";
import { appendVersion, auditEntry, createDocument, getDocumentAccess, physicalDocumentBytes, requireMountPoint, transferSpaceUsage } from "./documents.js";
import { getEffectiveSystemSettings } from "./settings.js";
import { documentTypeCatalogue, resolveDocumentMetadata } from "./document-types.js";
import { assertSpaceAllowance, getSpaceAllowance, provisionSpace, type SpaceAllowance } from "./spaces.js";
import { assertMoveStorageManifest, beginStorageOperation, markStorageWritten, requestStorageRecovery } from "./storage-operations.js";
import { storageWriteDeadlineMs } from "../dms/storage-operations.js";

/** Çalışan kişisel alanı için varsayılan kota; kalan kullanıcı kotasıyla sınırlanır. */
const personalSpaceQuotaBytes = 2n * 1024n ** 3n;
const personalSpaceMinimumQuota = 256n * 1024n ** 2n;

/** Belge türü → departman adı varsayılan eşleştirmeleri (departman kurulumu sırasında kural olarak yazılır). */
const defaultRoutingTargets: Record<string, string> = {
  "Sözleşme": "Hukuk",
  "Fatura": "Finans",
  "Personel belgesi": "İnsan Kaynakları",
  "Satın alma talebi": "Satın Alma",
  "Teknik çizim": "Teknik",
  "Kalite sertifikası": "Kalite",
  "Prosedür": "Kalite",
};

export { gmailConfigFrom } from "../dms/external-services.js";

/**
 * Departman ortak alanına eklenen çalışan için yalnız kendisinin eriştiği kişisel alan açar. Alan çalışanın
 * kendi kotasından ve alan limitinden düşer; limit yetersizse işlem atlanır ve denetim izine yazılır. Departmanı kuran
 * sistem yöneticisi kontrol ve test için alana salt okunur (VIEWER) denetim üyesi olarak eklenir; başka üye eklenemez.
 * Seed betikleri sabit bir denetim bağlamıyla (oturumsuz) çağırabilir.
 */
export async function ensurePersonalSpace(
  nextcloud: NextcloudClient,
  config: AppConfig,
  request: AuditRequestContext,
  department: string,
  userId: string,
): Promise<{ id: string; created: boolean } | null> {
  const existing = await prisma.sharedSpace.findFirst({ where: { ownerId: userId, kind: "PERSONAL", department, deletedAt: null }, select: { id: true } });
  if (existing) {
    await ensurePersonalSpaceInspector(request, existing.id, department, userId);
    return { id: existing.id, created: false };
  }
  const allowance = await getSpaceAllowance(config, userId);
  if (allowance.spaceCount >= allowance.maxSpaces || allowance.remainingQuota < personalSpaceMinimumQuota) {
    await createActivityAudit(auditEntry(request, { action: "PERSONAL_SPACE_SKIPPED", objectType: "space", objectId: userId, objectName: `${department} · Kişisel alan`, outcome: "FAILED", metadata: { reason: allowance.spaceCount >= allowance.maxSpaces ? "SPACE_LIMIT_REACHED" : "QUOTA_EXCEEDED", targetUserId: userId } }));
    return null;
  }
  const quotaBytes = allowance.remainingQuota < personalSpaceQuotaBytes ? allowance.remainingQuota : personalSpaceQuotaBytes;
  const result = await provisionSpace(nextcloud, {
    ownerId: userId,
    name: `${department} · Kişisel alan`,
    description: "Departman çalışanının yalnız kendisine açık belge alanı. Üye eklenemez; departmanı kuran sistem yöneticisi salt okunur denetim üyesidir.",
    visibility: "PRIVATE",
    kind: "PERSONAL",
    department,
    quotaBytes,
  });
  await createActivityAudit(auditEntry(request, {
      action: result.ok ? "PERSONAL_SPACE_CREATED" : "SPACE_PROVISIONING_FAILED",
      objectType: "space",
      objectId: result.space.id,
      objectName: result.space.name,
      spaceId: result.space.id,
      outcome: result.ok ? "SUCCESS" : "FAILED",
      metadata: { department, ownerId: userId, quotaBytes: quotaBytes.toString(), ...(result.ok ? {} : { errorCode: result.errorCode }) },
    }));
  if (!result.ok) throw result.error;
  await ensurePersonalSpaceInspector(request, result.space.id, department, userId);
  return { id: result.space.id, created: true };
}

/**
 * Departman alanının sistem yöneticisi sahibini kişisel alana salt okunur denetim üyesi (VIEWER) yapar; idempotenttir.
 * Üyelik denetim izine yazılır. Sahibi sistem yöneticisi olan bir departman alanı yoksa hiçbir şey yapılmaz.
 */
async function ensurePersonalSpaceInspector(request: AuditRequestContext, spaceId: string, department: string, ownerId: string): Promise<void> {
  const departmentSpace = await prisma.sharedSpace.findFirst({
    where: { kind: "SHARED", department, deletedAt: null, owner: { role: "SYSTEM_ADMIN", status: "ACTIVE" } },
    select: { ownerId: true },
    orderBy: { createdAt: "asc" },
  });
  const inspectorId = departmentSpace?.ownerId;
  if (!inspectorId || inspectorId === ownerId) return;
  const existing = await prisma.spaceMember.findUnique({ where: { spaceId_userId: { spaceId, userId: inspectorId } }, select: { userId: true } });
  if (existing) return;
  await prisma.spaceMember.create({ data: { spaceId, userId: inspectorId, role: "VIEWER", permissions: RolePermissions.VIEWER } });
  await createActivityAudit(auditEntry(request, { action: "PERSONAL_SPACE_INSPECTOR_ADDED", objectType: "user", objectId: inspectorId, objectName: `${department} · Kişisel alan`, spaceId, metadata: { department, ownerId, inspectorId, role: "VIEWER" } }));
}

const gibibyte = 1024n ** 3n;
const mebibyte = 1024n ** 2n;

/** Kota değerlerini arayüzdeki gibi GB/MB olarak yazar; tam bölünmeyen değerler iki ondalıkla GB'a çevrilir. */
function formatQuota(bytes: bigint): string {
  if (bytes <= 0n) return "0 GB";
  if (bytes % gibibyte === 0n) return `${bytes / gibibyte} GB`;
  if (bytes < gibibyte && bytes % mebibyte === 0n) return `${bytes / mebibyte} MB`;
  return `${new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 }).format(Number(bytes) / Number(gibibyte))} GB`;
}

/**
 * Departman kurulumunun açacağı alanların tamamını (eksik departmanlar + gerekiyorsa belge kabul alanı) kalan
 * kullanıcı kotasıyla tek seferde karşılaştırır. Yetersizse hiçbir alan açılmadan 422 döner; böylece kurulum
 * yarıda kalmaz ve mesaj gereken ile kalan miktarı birlikte söyler. Kurumsal departman alanları yöneticinin
 * kişisel alan adet limitine girmediğinden adet limiti burada denetlenmez.
 */
export function assertDepartmentSetupAllowance(allowance: SpaceAllowance, spacesNeeded: number, quotaBytes: bigint): void {
  if (spacesNeeded <= 0) return;
  const quotaNeeded = BigInt(spacesNeeded) * quotaBytes;
  if (quotaNeeded > allowance.remainingQuota) {
    throw new AppError(
      422,
      "QUOTA_EXCEEDED",
      `Departman kurulumu için ${spacesNeeded} alan × ${formatQuota(quotaBytes)} = ${formatQuota(quotaNeeded)} kota gerekiyor; kullanıcı kotanızın kalan kısmı ${formatQuota(allowance.remainingQuota)}. Hiçbir alan oluşturulmadı. Alan başına kotayı düşürün ya da kullanıcı kotanızı (Yönetim → Kullanıcılar) artırın.`,
      { spacesNeeded, quotaBytes: quotaBytes.toString(), quotaNeededBytes: quotaNeeded.toString(), remainingQuotaBytes: allowance.remainingQuota.toString() },
    );
  }
}

type DepartmentSetupResult = {
  departments: Array<{ id: string; name: string; department: string; created: boolean }>;
  intake: { id: string; name: string; created: boolean };
  rules: number;
};

/** Departman ortak alanlarını, belge kabul alanını ve varsayılan yönlendirme kurallarını idempotent kurar. */
export async function setupDepartments(
  nextcloud: NextcloudClient,
  config: AppConfig,
  request: FastifyRequest,
  userId: string,
  names: string[],
  quotaBytes: bigint,
): Promise<DepartmentSetupResult> {
  const requested = [...new Set(names.map((name) => name.trim()).filter(Boolean))];
  const existingSpaces = await prisma.sharedSpace.findMany({
    where: { ownerId: userId, kind: "SHARED", department: { in: requested }, deletedAt: null },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, department: true },
  });
  const existingByDepartment = new Map<string, { id: string; name: string }>();
  for (const space of existingSpaces) {
    if (space.department && !existingByDepartment.has(space.department)) existingByDepartment.set(space.department, { id: space.id, name: space.name });
  }
  let intake = await prisma.sharedSpace.findFirst({ where: { ownerId: userId, kind: "INTAKE", deletedAt: null }, select: { id: true, name: true } });
  // Ön kontrol: açılacak alanların tamamı (eksik departmanlar + gerekiyorsa kabul alanı) kalan kotaya sığmıyorsa
  // hiçbir alan oluşturulmadan durulur. Döngü içindeki tekil denetimler yalnız eşzamanlı isteklere karşı güvencedir.
  const spacesNeeded = requested.filter((department) => !existingByDepartment.has(department)).length + (intake ? 0 : 1);
  if (spacesNeeded > 0) assertDepartmentSetupAllowance(await getSpaceAllowance(config, userId), spacesNeeded, quotaBytes);

  const departments: DepartmentSetupResult["departments"] = [];
  for (const department of requested) {
    const existing = existingByDepartment.get(department);
    if (existing) {
      departments.push({ id: existing.id, name: existing.name, department, created: false });
      continue;
    }
    // Kurumsal departman alanları merkezi sistem konfigürasyonudur; yöneticinin kişisel alan adet limitine girmez.
    assertSpaceAllowance(await getSpaceAllowance(config, userId), quotaBytes, { ignoreSpaceCount: true });
    const result = await provisionSpace(nextcloud, {
      ownerId: userId,
      name: department,
      description: `${department} departmanının ortak belge alanı.`,
      visibility: "PRIVATE",
      kind: "SHARED",
      department,
      quotaBytes,
    });
    await createActivityAudit(auditEntry(request, {
        action: result.ok ? "SPACE_CREATED" : "SPACE_PROVISIONING_FAILED",
        objectType: "space",
        objectId: result.space.id,
        objectName: result.space.name,
        spaceId: result.space.id,
        outcome: result.ok ? "SUCCESS" : "FAILED",
        metadata: { kind: "SHARED", department, quotaBytes: quotaBytes.toString(), source: "department-setup", ...(result.ok ? {} : { errorCode: result.errorCode }) },
      }));
    if (!result.ok) throw result.error;
    departments.push({ id: result.space.id, name: result.space.name, department, created: true });
  }

  let intakeCreated = false;
  if (!intake) {
    assertSpaceAllowance(await getSpaceAllowance(config, userId), quotaBytes, { ignoreSpaceCount: true });
    const result = await provisionSpace(nextcloud, {
      ownerId: userId,
      name: "Belge Kabul",
      description: "Taranan belgelerin ve e-posta eklerinin sınıflandırılıp departman alanlarına yönlendirildiği kabul alanı.",
      visibility: "PRIVATE",
      kind: "INTAKE",
      quotaBytes,
    });
    await createActivityAudit(auditEntry(request, {
        action: result.ok ? "SPACE_CREATED" : "SPACE_PROVISIONING_FAILED",
        objectType: "space",
        objectId: result.space.id,
        objectName: result.space.name,
        spaceId: result.space.id,
        outcome: result.ok ? "SUCCESS" : "FAILED",
        metadata: { kind: "INTAKE", quotaBytes: quotaBytes.toString(), source: "department-setup", ...(result.ok ? {} : { errorCode: result.errorCode }) },
      }));
    if (!result.ok) throw result.error;
    intake = { id: result.space.id, name: result.space.name };
    intakeCreated = true;
  }

  let rules = 0;
  for (const [type, departmentName] of Object.entries(defaultRoutingTargets)) {
    const target = departments.find((item) => item.department === departmentName);
    if (!target) continue;
    const existingRule = await prisma.routingRule.findUnique({ where: { intakeSpaceId_documentType: { intakeSpaceId: intake.id, documentType: type } } });
    if (existingRule) continue;
    await prisma.routingRule.create({ data: { intakeSpaceId: intake.id, documentType: type, targetSpaceId: target.id, automatic: true } });
    rules += 1;
  }
  await createActivityAudit(auditEntry(request, { action: "DEPARTMENTS_CONFIGURED", objectType: "space", objectId: intake.id, objectName: intake.name, spaceId: intake.id, metadata: { departments: departments.map((item) => item.department), created: departments.filter((item) => item.created).length, rulesCreated: rules } }));
  return { departments, intake: { ...intake, created: intakeCreated }, rules };
}

type RoutingChoice = { targetSpaceId: string; type: string };
export type RoutingLeaseContext = { outboxId: string; leaseToken: string; expectedVersionId: string; signal?: AbortSignal };

type RoutingSnapshot = { id: string; revision: number; currentVersionId: string | null; spaceId: string; status: string };
const routingChanged = (context?: RoutingLeaseContext) => new AppError(409, context ? "INTAKE_ROUTING_STALE" : "DOCUMENT_CHANGED", "Belge sınıflandırma sırasında değişti. Güncel belgeyi yenileyin.");

/** The document lock precedes the outbox lock, matching appendVersion's commit order. */
async function assertRoutingSnapshot(tx: Prisma.TransactionClient, snapshot: RoutingSnapshot, context?: RoutingLeaseContext): Promise<void> {
  context?.signal?.throwIfAborted();
  const rows = await tx.$queryRaw<Array<RoutingSnapshot & { deletedAt: Date | null }>>`SELECT "id", "revision", "currentVersionId", "spaceId", "status", "deletedAt" FROM "Document" WHERE "id" = ${snapshot.id}::uuid FOR UPDATE`;
  const current = rows[0];
  if (!current || current.deletedAt || current.revision !== snapshot.revision || current.currentVersionId !== snapshot.currentVersionId
    || current.spaceId !== snapshot.spaceId || current.status !== snapshot.status
    || (context && current.currentVersionId !== context.expectedVersionId)) throw routingChanged(context);
  await assertRoutingLease(tx, context);
}

async function assertRoutingLease(tx: Prisma.TransactionClient, context?: RoutingLeaseContext): Promise<void> {
  context?.signal?.throwIfAborted();
  if (!context) return;
  const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`UPDATE "DmsOutbox" SET "leaseToken" = "leaseToken" WHERE "id" = ${context.outboxId}::uuid AND "status" = 'PROCESSING' AND "leaseToken" = ${context.leaseToken}::uuid AND "leaseUntil" > timezone('utc', now()) RETURNING "id"`);
  if (!rows.length) throw new AppError(409, "INTAKE_ROUTING_LEASE_LOST", "Belge kabul yönlendirmesinin çalışma hakkı değişti.");
}
export type RoutingResult =
  | { status: "not_intake" }
  | { status: "manual"; reason: string }
  | { status: "pending" }
  | ({ status: "needs_review" } & Partial<IntakeClassification> & { reason: string })
  | { status: "routed"; type: string; targetSpaceId: string; versionId: string };

/**
 * OCR sonrası belge türünü belirler (ayar açık ve anahtar tanımlıysa yapay zekâ, yoksa kurallar) ve kurallara göre
 * departman alanına yönlendirir. Belirsiz, gizli, personel veya düşük OCR puanlı belgeler kontrol bekler. Kural
 * yöneticinin politikasıdır: model kuraldan farklı bir departman önerirse otomatik yönlendirme durur ve kontrol istenir;
 * tür için kural yoksa modelin önerisi hedef olarak sunulur. Elle seçim yalnız yazma yetkisi olan hedeflere yapılabilir;
 * otomatik kurallar kişisel alanlara veya kabul alanlarına yönlendirmez. Dosyalar hedef alanın Nextcloud
 * klasörüne taşınır ve yeni üstveri sürümü oluşturulur.
 */
export async function classifyAndRoute(storage: DocumentStorage, config: AppConfig, request: FastifyRequest, userId: string, documentId: string, choice?: RoutingChoice, context?: RoutingLeaseContext): Promise<RoutingResult> {
  context?.signal?.throwIfAborted();
  const access = await getDocumentAccess(documentId, userId, Permission.EDIT);
  const { document, space } = access;
  if (context && document.currentVersionId !== context.expectedVersionId) throw routingChanged(context);
  const updateRoutingRecord = (data: Prisma.IntakeRecordUpdateInput) => prisma.$transaction(async (tx) => {
    await assertRoutingSnapshot(tx, document, context);
    return tx.intakeRecord.update({ where: { documentId }, data });
  });
  if (space.kind !== "INTAKE") return { status: "not_intake" };
  if (document.status !== "DRAFT") return { status: "manual", reason: "Yalnızca taslak belgeler yönlendirilir." };
  const version = document.currentVersion;
  if (!version || version.malwareScan !== "CLEAN" || version.processing !== "READY") return { status: "pending" };
  assertScannedVersion(version, config);

  const pages = await prisma.documentPage.findMany({ where: { versionId: version.id }, orderBy: { number: "asc" }, select: { text: true, confidence: true } });
  const departmentSpaces = await prisma.sharedSpace.findMany({
    where: { kind: "SHARED", department: { not: null }, deletedAt: null, closedAt: null, provisioningStatus: "ACTIVE" },
    select: { id: true, name: true, department: true },
    orderBy: { name: "asc" },
  });
  // Elle yönlendirmede tür kullanıcı seçimidir, model çağrılmaz; otomatik akışta ayar ve anahtar varsa model kullanılır.
  const settings = await getEffectiveSystemSettings(config);
  const policy = externalServicePolicy(config, settings.aiClassification);
  const types = (await documentTypeCatalogue()).map((type) => type.name);
  const prediction = await classifyIntakeText(pages.map((page) => page.text).join("\n"), { filename: version.filename, departments: departmentSpaces.map((entry) => entry.department!), types }, {
    enabled: !choice && policy.aiClassification.enabled,
    apiKey: policy.aiClassification.enabled ? config.OPENAI_API_KEY : undefined,
    model: config.OPENAI_CLASSIFICATION_MODEL,
    log: (message, error) => request.log.warn({ err: error, documentId }, message),
  });
  const type = choice?.type ?? prediction.type;
  if (!types.includes(type)) throw new AppError(400, "DOCUMENT_TYPE_INVALID", "Açık bir belge türü seçin.");
  const rule = await prisma.routingRule.findUnique({ where: { intakeSpaceId_documentType: { intakeSpaceId: space.id, documentType: type } }, include: { targetSpace: { select: { name: true } } } });
  const suggested = prediction.department ? departmentSpaces.find((entry) => entry.department === prediction.department) ?? null : null;
  const suggestionConflicts = Boolean(rule && suggested && suggested.id !== rule.targetSpaceId);
  const targetId = choice?.targetSpaceId ?? rule?.targetSpaceId ?? suggested?.id ?? null;
  let allowed = Boolean(choice) || Boolean(
    rule?.automatic
    && !suggestionConflicts
    && prediction.confidence >= 85
    && confidentialityRank[document.confidentiality] < confidentialPermissionThreshold
    && type !== "Personel belgesi"
    && !pages.some((page) => !page.text.trim() || (page.confidence != null && page.confidence < 80)),
  );
  let target: SharedSpace | null = null;
  if (!targetId) {
    allowed = false;
  } else {
    try {
      const targetAccess = await getSpaceAccess(targetId, userId);
      if (targetAccess.space.closedAt || !hasPermission(targetAccess.permissions, Permission.UPLOAD)) throw new AppError(403, "FORBIDDEN", "Yetki yok.");
      target = targetAccess.space;
    } catch (error) {
      if (choice) throw new AppError(403, "INTAKE_TARGET_FORBIDDEN", "Hedef alana yazma yetkiniz yok.", { cause: error instanceof AppError ? error.code : undefined });
      allowed = false;
    }
    if (target && (target.kind === "INTAKE" || target.id === space.id)) {
      if (choice) throw new AppError(400, "INTAKE_TARGET_INVALID", "Hedef alan bir belge kabul alanı olamaz.");
      allowed = false;
    }
    if (target && !choice && target.kind === "PERSONAL") allowed = false;
  }

  const reason = suggestionConflicts && rule && suggested
    ? `${prediction.reason} Yapay zekâ "${suggested.name}" alanını önerdi, kural "${rule.targetSpace.name}" diyor; kontrol gerekli.`
    : prediction.reason;
  const recordData = { predictedType: prediction.type, confidence: prediction.confidence, reason: reason.slice(0, 500), classifier: prediction.classifier, status: "NEEDS_REVIEW" as const, targetSpaceId: target?.id ?? null };
  await prisma.$transaction(async (tx) => {
    await assertRoutingSnapshot(tx, document, context);
    await tx.intakeRecord.upsert({ where: { documentId }, create: { documentId, sourceSpaceId: space.id, ...recordData }, update: recordData });
  });
  if (!allowed || !target) return { status: "needs_review", ...prediction };

  // A classifier cannot invent required business metadata or carry fields from a different type.
  let routedMetadata;
  try {
    routedMetadata = (await resolveDocumentMetadata({ ...metadataFromDocument(document), type,
      ...(type !== document.type ? { typeSchemaId: undefined, dynamicMetadata: {} } : {}),
    }, { existing: document })).metadata;
  } catch (error) {
    if (choice) throw error;
    if (!(error instanceof AppError)) throw error;
    const reason = "Belge türünün zorunlu bilgilerini belge detayından doldurun; otomatik yönlendirme yapılmadı.";
    await updateRoutingRecord({ reason, status: "NEEDS_REVIEW" });
    return { status: "needs_review", ...prediction, reason };
  }

  const duplicate = await prisma.document.findFirst({ where: { spaceId: target.id, number: document.number }, select: { id: true } });
  if (duplicate) {
    if (choice) throw new AppError(409, "INTAKE_NUMBER_CONFLICT", "Hedef alanda bu belge numarası kullanılıyor.");
    await updateRoutingRecord({ reason: "Hedef alanda belge numarası çakışması var." });
    return { status: "needs_review", ...prediction, reason: "Hedef alanda belge numarası çakışması var." };
  }
  const totalBytes = await physicalDocumentBytes(documentId);
  if (target.usedBytes + totalBytes > target.quotaBytes) {
    if (choice) throw new AppError(422, "SPACE_QUOTA_EXCEEDED", "Hedef alanın kullanılabilir alanı yetersiz.");
    await updateRoutingRecord({ reason: "Hedef alanın kotası yetersiz." });
    return { status: "needs_review", ...prediction, reason: "Hedef alanın kotası yetersiz." };
  }

  const sourceMount = requireMountPoint(space);
  const targetMount = requireMountPoint(target);
  const targetSpace = target;
  await prisma.$transaction((tx) => assertRoutingLease(tx, context));
  const operation = await beginStorageOperation({ kind: "MOVE", documentId: document.id, actorId: userId, sourceSpaceId: space.id, targetSpaceId: targetSpace.id, sourceMount, targetMount, bytes: totalBytes, expectedRevision: document.revision });
  try {
    const signal = context?.signal ? AbortSignal.any([context.signal, AbortSignal.timeout(storageWriteDeadlineMs)]) : AbortSignal.timeout(storageWriteDeadlineMs);
    signal.throwIfAborted();
    await assertMoveStorageManifest(storage, operation, signal);
    await storage.moveDocumentFolder(sourceMount, document.id, targetMount, signal);
    await markStorageWritten(operation);
    const result = await appendVersion(storage, {
      request,
      userId,
      document,
      space,
      expectedRevision: document.revision,
      content: { kind: "copy", source: version },
      storageOperation: operation,
      metadata: routedMetadata,
      documentPatch: { spaceId: targetSpace.id, type },
      audit: { action: choice ? "DOCUMENT_ROUTED_MANUALLY" : "DOCUMENT_ROUTED_AUTOMATICALLY", metadata: { fromSpaceId: space.id, toSpaceId: targetSpace.id, type, confidence: prediction.confidence } },
      extend: async (tx) => {
        await assertRoutingLease(tx, context);
        await tx.intakeRecord.update({ where: { documentId }, data: { status: "ROUTED", targetSpaceId: targetSpace.id } });
        await transferSpaceUsage(tx, space.id, targetSpace.id, totalBytes);
        await createActivityAudit(auditEntry(request, { action: "INTAKE_DOCUMENT_ROUTED", objectId: document.id, objectName: document.title, spaceId: space.id, userId, metadata: { toSpaceId: targetSpace.id, number: document.number, type } }), tx);
      },
    });
    return { status: "routed", type, targetSpaceId: targetSpace.id, versionId: result.versionId };
  } catch (error) {
    await requestStorageRecovery(operation, error).catch((recoveryError) => request.log.error({ err: recoveryError, operationId: operation.id }, "intake recovery intent remains pending after journal update failure"));
    throw error;
  }
}

function deterministicDocumentId(...parts: string[]): string {
  const hex = createHash("sha256").update(parts.join("\0")).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

type GmailImportResult = { imported: Array<{ id: string; versionId: string; filename: string }>; skipped: string[]; more: boolean };

/**
 * Belge kabul etiketindeki ekleri içe alır. Aynı posta kutusu/ileti/ek üçlüsü ikinci kez belge oluşturmaz.
 * Doğrulanamayan ekler atlanır; altyapı hataları imleci ilerletmeden isteği durdurur.
 */
export async function importGmailAttachments(
  storage: DocumentStorage,
  config: AppConfig,
  request: FastifyRequest,
  userId: string,
  intakeSpaceId: string,
  fetcher: typeof fetch = fetch,
): Promise<GmailImportResult> {
  if (!config.DMS_GMAIL_INTAKE_ENABLED) throw new AppError(503, "GMAIL_INTAKE_DISABLED", "Gmail belge kabul bu ortamda kapalıdır.");
  const gmail = gmailConfigFrom(config);
  if (!gmailConfigured(gmail) || gmail.intakeSpaceId !== intakeSpaceId) {
    throw new AppError(503, "GMAIL_NOT_CONFIGURED", "Gmail bağlantısı bu alan için yapılandırılmadı.");
  }
  const state = await prisma.gmailCursor.findUnique({ where: { spaceId: intakeSpaceId } });
  const page = await fetchGmailAttachments(gmail, state?.cursor ?? "", fetcher);
  const imported: GmailImportResult["imported"] = [];
  const skipped = [...page.skipped];
  const malwareScanner = new MalwareScanner(config);
  for (const attachment of page.attachments) {
    const documentId = deterministicDocumentId(gmail.mailbox!, attachment.messageId, attachment.partId);
    const exists = await prisma.document.findUnique({ where: { id: documentId }, select: { id: true } });
    if (exists) continue;
    let file;
    try {
      file = validateDocumentFile(attachment.filename, Buffer.from(attachment.data), config.DMS_MAX_DOCUMENT_BYTES);
    } catch (error) {
      skipped.push(`${attachment.filename}: ${error instanceof AppError ? error.message : "doğrulanamadı"}`);
      continue;
    }
    const metadata = parseDocumentMetadata({
      title: (attachment.subject || attachment.filename).slice(0, 250),
      type: "Diğer",
      notes: `Gmail eki · Gönderen: ${attachment.from}`.slice(0, 4000),
    });
    const space = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: intakeSpaceId } });
    const result = await createDocument(storage, { request, userId, space, file, metadata, documentId, source: "GMAIL", scanner: malwareScanner });
    imported.push({ id: result.id, versionId: result.versionId, filename: file.filename });
  }
  await prisma.gmailCursor.upsert({
    where: { spaceId: intakeSpaceId },
    create: { spaceId: intakeSpaceId, cursor: page.cursor },
    update: { cursor: page.cursor },
  });
  await createActivityAudit(auditEntry(request, { action: "GMAIL_ATTACHMENTS_IMPORTED", objectType: "space", objectId: intakeSpaceId, spaceId: intakeSpaceId, metadata: { imported: imported.length, skipped: skipped.length, more: Boolean(page.cursor) } }));
  return { imported, skipped, more: Boolean(page.cursor) };
}
