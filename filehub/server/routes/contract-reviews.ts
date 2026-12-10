import { createHash } from "node:crypto";
import { Prisma, type ContractReview } from "@prisma/client";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { assertScannedVersion, MalwareScanner } from "../dms/malware.js";
import { applyContractChanges, parseContractProfile, validateContractPages, type ContractPage, type ContractReport } from "../dms/contract-domain.js";
import { buildContractDocx } from "../dms/contract-docx.js";
import { reviewWithOpenAI } from "../dms/contract-provider.js";
import { externalServicePolicy } from "../dms/external-services.js";
import { metadataFromDocument, pageLimits, type ValidatedPage } from "../dms/domain.js";
import { DocumentStorage } from "../dms/storage.js";
import { AppError, notFound } from "../lib/errors.js";
import { Permission } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { createActivityAudit, writeAudit } from "../services/audit.js";
import { requireAuth, requireCsrf } from "../services/auth.js";
import { isGoverned } from "../access/guard.js";
import { appendVersion, getDocumentAccess } from "../services/documents.js";

const documentParams = z.object({ id: z.string().uuid() });
const startSchema = z.object({
  requestId: z.string().uuid(),
  versionId: z.string().uuid(),
  profile: z.unknown(),
  apiKey: z.string().max(1024).optional(),
}).strict();
const draftSchema = z.object({
  reviewId: z.string().uuid(),
  revision: z.number().int().min(1),
  confirmed: z.boolean(),
  selections: z.unknown(),
}).strict();

const RUNNING_LOCK_MS = 5 * 60_000;
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function sourcePages(versionId: string): Promise<ContractPage[]> {
  return prisma.documentPage.findMany({ where: { versionId }, orderBy: { number: "asc" }, select: { number: true, text: true, confidence: true } });
}

function pagesHash(pages: ContractPage[]): string {
  return createHash("sha256").update(JSON.stringify(pages.map((page) => ({ number: page.number, text: page.text, confidence: page.confidence ?? null })))).digest("hex");
}

function serializeReview(review: ContractReview) {
  return {
    id: review.id,
    documentId: review.documentId,
    versionId: review.versionId,
    status: review.status,
    profile: review.profile,
    model: review.model,
    result: review.result,
    error: review.error,
    selection: review.selection,
    draftVersionId: review.draftVersionId,
    createdById: review.createdById,
    createdAt: review.createdAt,
    updatedAt: review.updatedAt,
  };
}

export async function contractReviewRoutes(app: FastifyInstance, config: AppConfig, nextcloud: NextcloudClient) {
  const storage = new DocumentStorage(nextcloud);

  app.get("/api/dms/documents/:id/contract-reviews", { preHandler: [requireAuth] }, async (request) => {
    const { id } = documentParams.parse(request.params);
    await getDocumentAccess(id, request.auth!.userId);
    const reviews = await prisma.contractReview.findMany({ where: { documentId: id }, orderBy: { createdAt: "desc" }, take: 30 });
    return { ...externalServicePolicy(config).contractReview, model: config.OPENAI_CONTRACT_MODEL, reviews: reviews.map(serializeReview) };
  });

  app.post("/api/dms/documents/:id/contract-reviews", {
    preHandler: [requireAuth, requireCsrf],
    config: { rateLimit: { max: 20, timeWindow: "1 hour" } },
  }, async (request) => {
    const { id } = documentParams.parse(request.params);
    const body = startSchema.parse(request.body);
    const auth = request.auth!;
    const access = await getDocumentAccess(id, auth.userId, Permission.EDIT);
    const capability = externalServicePolicy(config).contractReview;
    if (!capability.enabled) throw new AppError(503, "CONTRACT_REVIEW_DISABLED", "AI sözleşme incelemesi bu ortamda kapalıdır.");
    if (body.apiKey !== undefined && !capability.userKeyAllowed) throw new AppError(403, "CONTRACT_USER_KEY_DISABLED", "Bu ortamda kullanıcı API anahtarı kabul edilmez.");
    const { document } = access;
    if (document.status === "ARCHIVED") throw new AppError(409, "DOCUMENT_ARCHIVED", "Arşivdeki belgeyi önce geri yükleyin.");
    const profile = parseContractProfile(body.profile);
    if (body.versionId !== document.currentVersionId) throw new AppError(409, "DOCUMENT_VERSION_CHANGED", "Belge sürümü değişti. Güncel belgeyi açın.");

    const previous = await prisma.contractReview.findFirst({ where: { id: body.requestId, documentId: id } });
    if (previous) {
      // PostgreSQL JSONB does not preserve object key order; replay compares the normalized fields.
      const previousProfile = parseContractProfile(previous.profile);
      if (previous.versionId !== body.versionId || !(["company", "role", "law", "priorities"] as const).every((field) => previousProfile[field] === profile[field])) {
        throw new AppError(409, "CONTRACT_REQUEST_MISMATCH", "İstek kimliği başka bir incelemeye ait.");
      }
      if (previous.status === "COMPLETED") return serializeReview(previous);
      throw new AppError(409, previous.status === "RUNNING" ? "CONTRACT_REVIEW_RUNNING" : "CONTRACT_REVIEW_FAILED", previous.status === "RUNNING"
        ? "İnceleme sürüyor veya kesilmiş olabilir. Geçmişi yenileyin; 5 dakika sonra yeni inceleme başlatabilirsiniz."
        : "Önceki inceleme başarısız. Yeni inceleme başlatın.");
    }

    const version = document.currentVersion;
    if (!version || version.malwareScan !== "CLEAN" || version.processing !== "READY") throw new AppError(400, "CONTRACT_TEXT_REQUIRED", "Önce zararlı içerik taramasını ve metin çıkarımı / OCR işlemini tamamlayın.");
    assertScannedVersion(version, config);
    const pages = await sourcePages(version.id);
    validateContractPages(pages);
    const key = config.OPENAI_API_KEY ?? body.apiKey;
    if (typeof key !== "string" || !key.trim()) throw new AppError(503, "CONTRACT_KEY_REQUIRED", "Yapay zekâ bağlantısı gerekli. OpenAI API anahtarını bağlantı alanına girin veya sunucuda tanımlayın.");
    if (key.length > 1024 || /[\r\n\s]/.test(key)) throw new AppError(400, "CONTRACT_KEY_INVALID", "API anahtarının biçimi geçersiz.");
    const model = config.OPENAI_CONTRACT_MODEL;
    const sourceHash = pagesHash(pages);

    // Kullanıcı başına aynı anda tek ücretli inceleme. Kesilen istekler 5 dakika sonra kilidi bırakır.
    try {
      await prisma.$transaction(async (tx) => {
        const running = await tx.contractReview.findFirst({ where: { createdById: auth.userId, status: "RUNNING", updatedAt: { gt: new Date(Date.now() - RUNNING_LOCK_MS) } }, select: { id: true } });
        if (running) throw new AppError(409, "CONTRACT_REVIEW_BUSY", "Başka bir incelemeniz sürüyor. Bitmesini bekleyin; kesildiyse 5 dakika sonra tekrar deneyin.");
        await tx.contractReview.create({ data: { id: body.requestId, documentId: id, versionId: version.id, status: "RUNNING", profile, model, sourceHash, createdById: auth.userId } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2002")) {
        throw new AppError(409, "CONTRACT_REVIEW_BUSY", "Başka bir incelemeniz sürüyor. Bitmesini bekleyin; kesildiyse 5 dakika sonra tekrar deneyin.");
      }
      throw error;
    }

    try {
      const result = await reviewWithOpenAI(key, model, profile, pages);
      await getDocumentAccess(id, auth.userId, Permission.EDIT); // Uzun süren model çağrısından sonra üyelik yeniden denetlenir.
      const completed = await prisma.$transaction(async (tx) => {
        const updated = await tx.contractReview.update({ where: { id: body.requestId }, data: { status: "COMPLETED", result: result as unknown as Prisma.InputJsonValue, error: "" } });
        await createActivityAudit({
          userId: auth.userId,
          spaceId: document.spaceId,
          action: "CONTRACT_REVIEW_COMPLETED",
          objectType: "document",
          objectId: id,
          objectName: document.title,
          ipAddress: request.ip,
          requestId: request.id,
          metadata: { reviewId: body.requestId, versionId: version.id, sequence: version.sequence, findings: result.findings.length, model },
        }, tx);
        return updated;
      });
      return serializeReview(completed);
    } catch (error) {
      const message = error instanceof AppError ? error.message : "İnceleme tamamlanamadı.";
      await prisma.contractReview.update({ where: { id: body.requestId }, data: { status: "FAILED", error: message.slice(0, 500) } }).catch(() => undefined);
      await writeAudit(request, { spaceId: document.spaceId, action: "CONTRACT_REVIEW_FAILED", objectType: "document", objectId: id, objectName: document.title, outcome: "FAILED", metadata: { reviewId: body.requestId, code: error instanceof AppError ? error.code : "UNEXPECTED" } }).catch(() => undefined);
      throw error;
    }
  });

  app.post("/api/dms/documents/:id/contract-draft", { preHandler: [requireAuth, requireCsrf], bodyLimit: 2 * 1024 * 1024 }, async (request, reply) => {
    const { id } = documentParams.parse(request.params);
    const body = draftSchema.parse(request.body);
    const auth = request.auth!;
    const access = await getDocumentAccess(id, auth.userId, Permission.EDIT);
    const { document } = access;
    if (body.confirmed !== true) throw new AppError(400, "CONTRACT_DRAFT_CONFIRMATION_REQUIRED", "Seçili değişiklikleri kontrol edip taslak oluşturmayı onaylayın.");
    const review = await prisma.contractReview.findFirst({ where: { id: body.reviewId, documentId: id, status: "COMPLETED" } });
    if (!review || !review.result) throw notFound("Tamamlanmış inceleme bulunamadı.");
    if (review.draftVersionId) return reply.code(200).send({ versionId: review.draftVersionId, replayed: true });
    if (["REVIEW", "CONTROL_PENDING", "APPROVAL_PENDING", "ARCHIVED", "CANCELLED"].includes(document.status)) throw new AppError(409, "DOCUMENT_LOCKED", "İş akışında bekleyen, iptal edilmiş veya arşivdeki belgeye yeni taslak eklenemez.");
    if (body.revision !== document.revision || review.versionId !== document.currentVersionId) {
      throw new AppError(409, "DOCUMENT_CHANGED", "Belge değişti. Güncel sürüm için yeniden inceleme yapın.");
    }
    const pages = await sourcePages(review.versionId);
    if (pagesHash(pages) !== review.sourceHash) throw new AppError(409, "CONTRACT_SOURCE_CHANGED", "Kaynak metin değişti. Yeniden inceleyin.");
    const report = review.result as unknown as ContractReport;
    const updated = applyContractChanges(pages, report, body.selections as never);
    if (updated.some((page) => page.text.length > pageLimits.maxPageCharacters) || updated.reduce((sum, page) => sum + page.text.length, 0) > pageLimits.maxTotalCharacters) {
      throw new AppError(413, "CONTRACT_DRAFT_TOO_LARGE", "Taslak metni işleme sınırını aşıyor.");
    }
    const bytes = buildContractDocx(updated);
    const generatedPages: ValidatedPage[] = updated.map((page) => ({ number: page.number, text: page.text, confidence: null }));
    const selections = body.selections as Prisma.InputJsonValue;
    const result = await appendVersion(storage, {
      scanner: new MalwareScanner(config),
      request,
      userId: auth.userId,
      document,
      space: access.space,
      expectedRevision: body.revision,
      governed: isGoverned(access.space),
      content: {
        kind: "generated",
        bytes,
        filename: `sozlesme-taslak-${review.id.slice(0, 8)}.docx`,
        mime: DOCX_MIME,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        pages: generatedPages,
        processor: "contract-draft",
      },
      metadata: metadataFromDocument(document),
      audit: { action: "CONTRACT_DRAFT_CREATED", metadata: { reviewId: review.id, selections: Array.isArray(body.selections) ? body.selections.length : 0 } },
      extend: async (tx, versionId) => {
        await tx.contractReview.update({
          where: { id: review.id },
          data: { draftVersionId: versionId, selection: { changes: selections, acceptedBy: auth.userId, acceptedAt: new Date().toISOString() } },
        });
      },
    });
    return reply.code(201).send({ versionId: result.versionId, sequence: result.sequence, replayed: false });
  });
}
