import assert from "node:assert/strict";
import test from "node:test";
import { strToU8, zipSync } from "fflate";
import { sanitizeDocumentFilename, validateDocumentFile } from "../../server/dms/files.js";
import { assertNotReservedPath, DocumentStorage, documentStoragePath, isReservedDocumentPath } from "../../server/dms/storage.js";
import { AppError } from "../../server/lib/errors.js";
import { UnsafePathError } from "../../server/lib/path.js";
import type { NextcloudClient } from "../../server/nextcloud/client.js";

const limit = 20 * 1024 * 1024;

function docx(entries: Record<string, string>): Buffer {
  const zipped = zipSync(Object.fromEntries(Object.entries(entries).map(([name, value]) => [name, strToU8(value)])));
  return Buffer.from(zipped.buffer, zipped.byteOffset, zipped.byteLength);
}

test("dosya uzantısı, MIME ve imza birlikte doğrulanır", () => {
  const pdf = validateDocumentFile("teklif.PDF", Buffer.from("%PDF-1.7\n%%EOF"), limit);
  assert.equal(pdf.mime, "application/pdf");
  assert.equal(pdf.extension, "pdf");
  assert.equal(pdf.sha256.length, 64);
  assert.throws(() => validateDocumentFile("sahte.pdf", Buffer.from("not pdf"), limit), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_CONTENT_MISMATCH");
  assert.throws(() => validateDocumentFile("metin.txt", Buffer.from("abc\0def"), limit), AppError);
  assert.throws(() => validateDocumentFile("payload.exe", Buffer.from("MZ"), limit), UnsafePathError);
  assert.throws(() => validateDocumentFile("veri.xlsx", Buffer.from([0x50, 0x4b, 3, 4]), limit), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_TYPE_UNSUPPORTED");
  assert.throws(() => validateDocumentFile("bos.txt", Buffer.alloc(0), limit), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_FILE_EMPTY");
  assert.throws(() => validateDocumentFile("buyuk.txt", Buffer.alloc(11), 10), (error: unknown) => error instanceof AppError && error.statusCode === 413);
});

test("DOCX yapısı ve makro içeriği denetlenir", () => {
  const valid = validateDocumentFile("sozlesme.docx", docx({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document/>" }), limit);
  assert.equal(valid.mime, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.throws(() => validateDocumentFile("bozuk.docx", docx({ "[Content_Types].xml": "<Types/>" }), limit), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_DOCX_INVALID");
  assert.throws(() => validateDocumentFile("makro.docx", docx({ "word/document.xml": "<w:document/>", "word/vbaProject.bin": "x" }), limit), AppError);
});

test("dosya adı gösterim adı olarak temizlenir", () => {
  assert.equal(sanitizeDocumentFilename("  ../gizli\\rapor" + String.fromCharCode(0) + ".pdf "), ".._gizli_rapor_.pdf");
  assert.equal(sanitizeDocumentFilename(""), "belge");
  assert.equal(sanitizeDocumentFilename("a".repeat(300)).length, 200);
});

test("long generated titles preserve the file extension and UTF-8 storage limits", () => {
  const filename = `${"Ş🛤️".repeat(100)}.docx`;
  const validated = validateDocumentFile(filename, docx({ "word/document.xml": "<w:document/>" }), limit);
  assert.equal(validated.extension, "docx");
  assert.ok(Buffer.byteLength(validated.filename) <= 200);
  const path = documentStoragePath("document", "12345678-1234-4123-8123-123456789abc", validated.filename);
  assert.ok(path.endsWith(".docx"));
  assert.ok(Buffer.byteLength(path.split("/").at(-1)!) <= 255);
  assert.doesNotThrow(() => encodeURIComponent(path));
  assert.throws(() => validateDocumentFile(`${"a".repeat(300)}.exe`, Buffer.from("MZ"), limit), UnsafePathError);
});

test("Belge Merkezi sistem klasörü dosya rotalarına kapalıdır", () => {
  assert.equal(isReservedDocumentPath(".belge-merkezi"), true);
  assert.equal(isReservedDocumentPath(".belge-merkezi/abc/def.pdf"), true);
  assert.equal(isReservedDocumentPath("Projeler/.belge-merkezi"), false);
  assert.equal(isReservedDocumentPath(""), false);
  assert.throws(() => assertNotReservedPath(".belge-merkezi/x"), (error: unknown) => error instanceof AppError && error.statusCode === 403);
  assert.doesNotThrow(() => assertNotReservedPath("Çizimler/plan.dwg"));
  assert.equal(documentStoragePath("doc-1", "ver-1", "Teklif Dosyası.pdf"), ".belge-merkezi/doc-1/ver-1_Teklif Dosyası.pdf");
});

test("depolama adaptörü klasörleri hazırlar ve yalnız beklenen yola yazar", async () => {
  const calls: string[] = [];
  const fake = {
    ensureFolder: async (mountPoint: string, path: string) => { calls.push(`MKCOL ${mountPoint}:${path}`); },
    putFile: async (mountPoint: string, path: string, body: Buffer, contentType: string) => { calls.push(`PUT ${mountPoint}:${path}:${body.length}:${contentType}`); },
    delete: async () => { throw new AppError(404, "NEXTCLOUD_404", "yok"); },
  } as unknown as NextcloudClient;
  const storage = new DocumentStorage(fake);
  await storage.put("Kalite — 1234", ".belge-merkezi/doc/ver_a.pdf", Buffer.from("%PDF-"), "application/pdf");
  assert.deepEqual(calls, ["MKCOL Kalite — 1234:.belge-merkezi", "MKCOL Kalite — 1234:.belge-merkezi/doc", "PUT Kalite — 1234:.belge-merkezi/doc/ver_a.pdf:5:application/pdf"]);
  await assert.rejects(storage.put("m", "Projeler/a.pdf", Buffer.from("x"), "text/plain"), AppError);
  await assert.doesNotReject(storage.delete("m", ".belge-merkezi/doc/ver_a.pdf"));
});
