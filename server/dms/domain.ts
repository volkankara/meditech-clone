import { z } from "zod";
import { AppError } from "../lib/errors.js";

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
export type DocumentType = (typeof documentTypes)[number];

export type DocumentStatusValue = "DRAFT" | "REVIEW" | "APPROVED" | "REJECTED" | "ARCHIVED";
export type DocumentDecisionValue = "SUBMIT" | "APPROVE" | "REJECT" | "ARCHIVE" | "RESTORE";
export type ConfidentialityValue = "INTERNAL" | "CONFIDENTIAL";

export const documentStatusLabels: Record<DocumentStatusValue, string> = {
  DRAFT: "Taslak",
  REVIEW: "Onay bekliyor",
  APPROVED: "Onaylı",
  REJECTED: "Düzeltme gerekli",
  ARCHIVED: "Arşivde",
};

export const processingLabels: Record<string, string> = {
  QUEUED: "İşleme bekliyor",
  PROCESSING: "İşleniyor",
  READY: "Aranabilir",
  FAILED: "İşleme hatası",
};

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

export const documentMetadataSchema = z.object({
  title: z.string().trim().min(1, "Belge başlığı gerekli.").max(250),
  number: z.string().trim().max(80).default(""),
  type: z.enum(documentTypes, { message: "Geçerli bir belge türü seçin." }),
  project: z.string().trim().max(250).default(""),
  company: z.string().trim().max(250).default(""),
  documentDate: dateField,
  expiry: dateField,
  confidentiality: z.enum(["INTERNAL", "CONFIDENTIAL"]).default("INTERNAL"),
  tags: z.string().trim().max(500).default(""),
  notes: z.string().trim().max(4000).default(""),
});

export type DocumentMetadata = z.infer<typeof documentMetadataSchema>;

/** Bilinmeyen alanları atar; eksik zorunlu alanlarda VALIDATION_ERROR üretir. */
export function parseDocumentMetadata(raw: unknown): DocumentMetadata {
  if (!raw || typeof raw !== "object") throw new AppError(400, "DOCUMENT_METADATA_INVALID", "Belge bilgileri okunamadı.");
  return documentMetadataSchema.parse(raw);
}

/** Bir belge kaydından üstveri anlık görüntüsü çıkarır (sürüm metadata alanı için). */
export function metadataFromDocument(document: {
  title: string; number: string; type: string; project: string; company: string; documentDate: string; expiry: string;
  confidentiality: ConfidentialityValue; tags: string; notes: string;
}): DocumentMetadata {
  return documentMetadataSchema.parse({
    title: document.title,
    number: document.number,
    type: document.type,
    project: document.project,
    company: document.company,
    documentDate: document.documentDate,
    expiry: document.expiry,
    confidentiality: document.confidentiality,
    tags: document.tags,
    notes: document.notes,
  });
}

export const allowedTransitions: Record<DocumentDecisionValue, DocumentStatusValue[]> = {
  SUBMIT: ["DRAFT", "REJECTED"],
  APPROVE: ["REVIEW"],
  REJECT: ["REVIEW"],
  ARCHIVE: ["APPROVED", "DRAFT", "REJECTED"],
  RESTORE: ["ARCHIVED"],
};

export const transitionTarget: Record<DocumentDecisionValue, DocumentStatusValue> = {
  SUBMIT: "REVIEW",
  APPROVE: "APPROVED",
  REJECT: "REJECTED",
  ARCHIVE: "ARCHIVED",
  RESTORE: "DRAFT",
};

export function assertTransition(status: DocumentStatusValue, action: DocumentDecisionValue): DocumentStatusValue {
  if (!allowedTransitions[action].includes(status)) {
    throw new AppError(409, "DOCUMENT_STATE_CHANGED", "Belgenin durumu değişti. Listeyi yenileyin.");
  }
  return transitionTarget[action];
}

/** Belge numarası verilmediğinde kimlikten türetilen okunabilir numara. */
export function defaultDocumentNumber(documentId: string): string {
  return `BRY-${documentId.replaceAll("-", "").slice(0, 8).toUpperCase()}`;
}

export type MetadataSuggestion = { type: DocumentType; number: string; method: string };

/** Çıkarılan metinden açıklanabilir kurallarla belge türü ve numara önerir. */
export function suggestMetadata(text: string): MetadataSuggestion {
  const normalized = normalizeSearchText(text);
  let type: DocumentType = "Diğer";
  if (/sertifika|certificate/.test(normalized)) type = "Kalite sertifikası";
  else if (/sozlesme|contract|agreement/.test(normalized)) type = "Sözleşme";
  else if (/fatura|invoice/.test(normalized)) type = "Fatura";
  else if (/prosedur|procedure/.test(normalized)) type = "Prosedür";
  else if (/cizim|drawing/.test(normalized)) type = "Teknik çizim";
  const number = text.match(/(?:belge|sertifika|fatura|certificate|invoice|document)\s*(?:no|number|numarası|numarasi)?[.:\s-]+([A-Z0-9][A-Z0-9/.-]{3,50})/i)?.[1] ?? "";
  return { type, number, method: "Metindeki anahtar kelime ve numara desenlerinden önerildi. Kaynak belgeyle doğrulayın." };
}

export const pageLimits = {
  maxPages: 1000,
  maxPageCharacters: 100_000,
  maxTotalCharacters: 3_000_000,
} as const;

export type ExtractedPageInput = { text: string; confidence?: number | null };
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
