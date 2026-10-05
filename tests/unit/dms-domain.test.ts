import assert from "node:assert/strict";
import test from "node:test";
import { ZodError } from "zod";
import {
  assertTransition,
  metadataAuditDiff,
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
  assert.equal(parseDocumentMetadata({ title: "x", type: "Yönetilen özel tür" }).type, "Yönetilen özel tür"); // Catalogue existence is validated by the write service.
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

test("metadata audit farkı yalnız değişen alanları taşır ve serbest notu redakte eder", () => {
  const previous = parseDocumentMetadata({ title: "Sözleşme", number: "S-1", type: "Sözleşme", project: "Ray", notes: "kişisel veri" });
  const next = parseDocumentMetadata({ title: "Yeni sözleşme", number: "S-1", type: "Sözleşme", project: "Ray", notes: "başka hassas veri" });
  const changes = metadataAuditDiff(previous, next);
  assert.deepEqual(changes.title, { previous: "Sözleşme", next: "Yeni sözleşme" });
  assert.deepEqual(changes.notes, { previous: "[REDACTED]", next: "[REDACTED]", previousLength: 12, nextLength: 17 });
  assert.equal(changes.project, undefined);
  assert.ok(!JSON.stringify(changes).includes("kişisel veri"));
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
