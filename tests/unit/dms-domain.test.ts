import assert from "node:assert/strict";
import test from "node:test";
import { ZodError } from "zod";
import {
  assertTransition,
  defaultDocumentNumber,
  metadataFromDocument,
  normalizeSearchText,
  parseDocumentMetadata,
  validateExtractedPages,
} from "../../server/dms/domain.js";
import { AppError } from "../../server/lib/errors.js";

test("Türkçe arama normalizasyonu büyük/küçük harf ve aksanlardan bağımsızdır", () => {
  assert.equal(normalizeSearchText("İSTANBUL"), "istanbul");
  assert.equal(normalizeSearchText("Çizim Şartnamesi"), "cizim sartnamesi");
  assert.equal(normalizeSearchText("Fatura No: FI-999"), "fatura no: fi-999");
});

test("belge üstverisi doğrulanır, bilinmeyen alanlar atılır ve varsayılanlar uygulanır", () => {
  const metadata = parseDocumentMetadata({ title: "  Ray sertifikası ", type: "Kalite sertifikası", documentDate: "2026-09-08", extra: "yok sayılır" });
  assert.equal(metadata.title, "Ray sertifikası");
  assert.equal(metadata.confidentiality, "INTERNAL");
  assert.equal(metadata.number, "");
  assert.equal("extra" in metadata, false);
  assert.throws(() => parseDocumentMetadata({ title: "", type: "Diğer" }), ZodError);
  assert.throws(() => parseDocumentMetadata({ title: "x", type: "Bilinmeyen tür" }), ZodError);
  assert.throws(() => parseDocumentMetadata({ title: "x", type: "Diğer", expiry: "2026-02-31" }), ZodError);
  assert.throws(() => parseDocumentMetadata("metin"), AppError);
});

test("belge kaydından üstveri anlık görüntüsü üretilir", () => {
  const snapshot = metadataFromDocument({ title: "Sözleşme", number: "S-1", type: "Sözleşme", project: "", company: "Tedarikçi", documentDate: "", expiry: "", confidentiality: "CONFIDENTIAL", tags: "", notes: "" });
  assert.equal(snapshot.company, "Tedarikçi");
  assert.equal(snapshot.confidentiality, "CONFIDENTIAL");
  const top = parseDocumentMetadata({ title: "Maaş listesi", type: "Personel belgesi", confidentiality: "TOP_SECRET" });
  assert.equal(top.confidentiality, "TOP_SECRET");
  assert.throws(() => parseDocumentMetadata({ title: "x", type: "Diğer", confidentiality: "SECRET" }), ZodError);
});

test("tek adımlı iş akışı geçişleri durum kurallarına bağlıdır", () => {
  assert.equal(assertTransition("DRAFT", "SUBMIT"), "APPROVAL_PENDING");
  assert.equal(assertTransition("REJECTED", "SUBMIT"), "APPROVAL_PENDING");
  assert.equal(assertTransition("RETURNED", "SUBMIT"), "APPROVAL_PENDING");
  assert.equal(assertTransition("APPROVAL_PENDING", "APPROVE"), "APPROVED");
  assert.equal(assertTransition("APPROVAL_PENDING", "RETURN"), "RETURNED");
  assert.equal(assertTransition("APPROVED", "REVISE"), "IN_REVISION");
  assert.equal(assertTransition("IN_REVISION", "CANCEL"), "CANCELLED");
  assert.equal(assertTransition("CANCELLED", "ARCHIVE"), "ARCHIVED");
  assert.equal(assertTransition("APPROVED", "ARCHIVE"), "ARCHIVED");
  assert.equal(assertTransition("ARCHIVED", "RESTORE"), "DRAFT");
  assert.throws(() => assertTransition("DRAFT", "APPROVE"), (error: unknown) => error instanceof AppError && error.statusCode === 409);
  assert.throws(() => assertTransition("APPROVAL_PENDING", "SUBMIT"), AppError);
  assert.throws(() => assertTransition("APPROVED", "CANCEL"), AppError, "Onaylı belge iptal edilemez; arşivlenir veya revize edilir.");
});

test("varsayılan belge numarası kimlikten türetilir", () => {
  assert.equal(defaultDocumentNumber("bb88b525-2378-4cb4-a542-100fefe5ec07"), "BRY-BB88B525");
});

test("çıkarılan sayfa metinleri sınırlara göre doğrulanır", () => {
  const pages = validateExtractedPages([{ text: "Birinci", confidence: 101.4 }, { text: "İkinci" }]);
  assert.equal(pages.length, 2);
  assert.equal(pages[0].number, 1);
  assert.equal(pages[0].confidence, 100);
  assert.equal(pages[1].confidence, null);
  assert.throws(() => validateExtractedPages([]), AppError);
  assert.throws(() => validateExtractedPages([{ text: 5 }]), AppError);
  assert.throws(() => validateExtractedPages(Array.from({ length: 1001 }, () => ({ text: "x" }))), AppError);
  assert.throws(() => validateExtractedPages([{ text: "x".repeat(100_001) }]), AppError);
});
