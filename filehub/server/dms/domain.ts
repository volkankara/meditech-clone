import { z } from "zod";
import { confidentialityLevels, type ConfidentialityValue, type DocumentStatusValue } from "../access/catalog.js";
import { AppError } from "../lib/errors.js";
import { companySnapshotSchema } from "./company-snapshot.js";

// Belge Merkezi alan kuralları: belge türleri, üstveri doğrulama, durum geçişleri ve metin normalizasyonu.
// Bu modül veritabanına veya Nextcloud'a bağımlı değildir; birim testleri doğrudan çalıştırır.

export const documentTypes = [
  "Sözleşme",
  "Kalite sertifikası",
  "Teknik çizim",
  "Fatura",
  "Personel belgesi",
  "Satın alma talebi",
  "Prosedür",
  "Yazışma",
  "Diğer",
] as const;
// The array is a built-in classifier fallback, not the authoritative managed catalogue.
export type DocumentType = string;

export type { ConfidentialityValue, DocumentStatusValue };
type DocumentDecisionValue = "SUBMIT" | "APPROVE" | "REJECT" | "RETURN" | "CANCEL" | "REVISE" | "ARCHIVE" | "RESTORE";

/** Türkçe duyarlı, aksan ve büyük/küçük harften bağımsız arama anahtarı üretir. */
export function normalizeSearchText(value: string): string {
  return value
    .toLocaleLowerCase("tr-TR")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i");
}

function isIsoDate(value: string): boolean {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

const dateField = z.string().trim().max(10).default("").refine(isIsoDate, "Geçerli bir tarih girin (YYYY-AA-GG).");

const documentMetadataSchema = z.object({
  title: z.string().trim().min(1, "Belge başlığı gerekli.").max(250),
  number: z.string().trim().max(80).default(""),
  externalNumber: z.string().trim().max(120).default(""),
  externalIssuer: z.string().trim().max(250).default(""),
  codeDepartment: z.string().trim().max(80).default(""),
  numberReason: z.string().trim().max(1000).optional(),
  numberSchemaId: z.string().uuid().optional(),
  type: z.string().trim().min(1).max(80),
  typeSchemaId: z.string().uuid().nullable().optional(),
  dynamicMetadata: z.record(z.string(), z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.array(z.string().max(120)).max(100)])).refine((values) => Object.keys(values).length <= 30).optional(),
  project: z.string().trim().max(250).default(""),
  company: z.string().trim().max(250).default(""),
  companySnapshot: companySnapshotSchema.nullable().optional(),
  documentDate: dateField,
  expiry: dateField,
  confidentiality: z.enum(confidentialityLevels).default("INTERNAL"),
  tags: z.string().trim().max(500).default(""),
  notes: z.string().trim().max(4000).default(""),
});

export type DocumentMetadata = z.infer<typeof documentMetadataSchema>;

export type MetadataAuditChange =
  | { previous: string; next: string }
  | { previous: "[REDACTED]"; next: "[REDACTED]"; previousLength: number; nextLength: number };

/** Bilinmeyen alanları atar; eksik zorunlu alanlarda VALIDATION_ERROR üretir. */
export function parseDocumentMetadata(raw: unknown): DocumentMetadata {
  if (!raw || typeof raw !== "object") throw new AppError(400, "DOCUMENT_METADATA_INVALID", "Belge bilgileri okunamadı.");
  return documentMetadataSchema.parse(raw);
}

/** Bir belge kaydından üstveri anlık görüntüsü çıkarır (sürüm metadata alanı için). */
export function metadataFromDocument(document: {
  title: string; number: string; type: string; project: string; company: string; documentDate: string; expiry: string;
  confidentiality: ConfidentialityValue; tags: string; notes: string;
  typeSchemaId?: string | null; dynamicMetadata?: unknown;
  codeDepartment?: string;
  externalNumber?: string; externalIssuer?: string;
  companySnapshot?: unknown;
}): DocumentMetadata {
  return documentMetadataSchema.parse({
    title: document.title,
    number: document.number,
    externalNumber: document.externalNumber ?? "",
    externalIssuer: document.externalIssuer ?? "",
    codeDepartment: document.codeDepartment ?? "",
    type: document.type,
    project: document.project,
    company: document.company,
    companySnapshot: document.companySnapshot ?? null,
    documentDate: document.documentDate,
    expiry: document.expiry,
    confidentiality: document.confidentiality,
    tags: document.tags,
    notes: document.notes,
    ...(document.typeSchemaId ? { typeSchemaId: document.typeSchemaId } : {}),
    ...(document.dynamicMetadata !== undefined ? { dynamicMetadata: document.dynamicMetadata } : {}),
  });
}

/**
 * Denetim izi için yalnız değişen alanları üretir. Serbest metin notları hassas veri içerebildiğinden değerleri
 * ActivityLog'a kopyalanmaz; sürüm snapshot'ında yetkili erişime açık kalırken audit yalnız değişimi ve uzunluğu taşır.
 */
export function metadataAuditDiff(previous: DocumentMetadata, next: DocumentMetadata): Partial<Record<keyof DocumentMetadata, MetadataAuditChange>> {
  const changes: Partial<Record<keyof DocumentMetadata, MetadataAuditChange>> = {};
  const fields = ["title", "number", "externalNumber", "externalIssuer", "codeDepartment", "type", "project", "company", "documentDate", "expiry", "confidentiality", "tags", "notes"] as const;
  for (const field of fields) {
    if (previous[field] === next[field]) continue;
    changes[field] = field === "notes"
      ? { previous: "[REDACTED]", next: "[REDACTED]", previousLength: previous[field].length, nextLength: next[field].length }
      : { previous: previous[field], next: next[field] };
  }
  const previousSnapshot = JSON.stringify(previous.companySnapshot ?? null), nextSnapshot = JSON.stringify(next.companySnapshot ?? null);
  if (previousSnapshot !== nextSnapshot) changes.companySnapshot = { previous: "[REDACTED]", next: "[REDACTED]", previousLength: previousSnapshot.length, nextLength: nextSnapshot.length };
  return changes;
}

// Tek adımlı (birimsiz alan) onay akışı: taslak → onay bekliyor → onaylandı/reddedildi/iade. Birimli alanlardaki
// belgelerin çok adımlı akışı server/access/workflow.ts içinde tanımlı adımlara göre ilerler.
const allowedTransitions: Record<DocumentDecisionValue, DocumentStatusValue[]> = {
  SUBMIT: ["DRAFT", "REJECTED", "RETURNED", "IN_REVISION"],
  APPROVE: ["APPROVAL_PENDING"],
  REJECT: ["APPROVAL_PENDING"],
  RETURN: ["APPROVAL_PENDING"],
  CANCEL: ["DRAFT", "APPROVAL_PENDING", "REJECTED", "RETURNED", "IN_REVISION"],
  REVISE: ["APPROVED"],
  ARCHIVE: ["APPROVED", "DRAFT", "REJECTED", "CANCELLED"],
  RESTORE: ["ARCHIVED"],
};

const transitionTarget: Record<DocumentDecisionValue, DocumentStatusValue> = {
  SUBMIT: "APPROVAL_PENDING",
  APPROVE: "APPROVED",
  REJECT: "REJECTED",
  RETURN: "RETURNED",
  CANCEL: "CANCELLED",
  REVISE: "IN_REVISION",
  ARCHIVE: "ARCHIVED",
  RESTORE: "DRAFT",
};

export function assertTransition(status: DocumentStatusValue, action: DocumentDecisionValue): DocumentStatusValue {
  if (!allowedTransitions[action].includes(status)) {
    throw new AppError(409, "DOCUMENT_STATE_CHANGED", "Belgenin durumu değişti. Listeyi yenileyin.");
  }
  return transitionTarget[action];
}

export const pageLimits = {
  maxPages: 1000,
  maxPageCharacters: 100_000,
  maxTotalCharacters: 3_000_000,
} as const;

type ExtractedPageInput = { text: string; confidence?: number | null };
export type ValidatedPage = { number: number; text: string; confidence: number | null };

/** İstemcinin gönderdiği sayfa metinlerini boyut ve tür sınırlarına göre doğrular. */
export function validateExtractedPages(pages: unknown): ValidatedPage[] {
  if (!Array.isArray(pages) || !pages.length || pages.length > pageLimits.maxPages) {
    throw new AppError(400, "DOCUMENT_PAGES_INVALID", "1–1.000 sayfa gerekli.");
  }
  let total = 0;
  const result = pages.map((page, index): ValidatedPage => {
    const record = page && typeof page === "object" ? page as ExtractedPageInput : null;
    if (!record || typeof record.text !== "string" || record.text.length > pageLimits.maxPageCharacters) {
      throw new AppError(400, "DOCUMENT_PAGE_TEXT_INVALID", "Sayfa metni geçersiz.");
    }
    total += record.text.length;
    const confidence = typeof record.confidence === "number" && Number.isFinite(record.confidence)
      ? Math.max(0, Math.min(100, Math.round(record.confidence)))
      : null;
    return { number: index + 1, text: record.text, confidence };
  });
  if (total > pageLimits.maxTotalCharacters) throw new AppError(413, "DOCUMENT_TEXT_TOO_LARGE", "Metin boyutu sınırı aşıldı.");
  return result;
}
