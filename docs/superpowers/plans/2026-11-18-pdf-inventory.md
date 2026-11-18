# PDF Belge Envanteri Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `GET /api/dms/export` JSON yerine okunabilir bir PDF belge envanteri döndürsün.

**Architecture:** Yeni `server/dms/inventory-pdf.ts` modülü satırları `@napi-rs/canvas` `PDFDocument` ile A4 yatay tabloya çizer. `server/services/document-manifest.ts` görünürlük/özet/geçici dosya akışını korur, yalnız JSON yazımı yerine bu çiziciyi besler. Route aynı güvenlik akışıyla PDF'i gönderir.

**Tech Stack:** TypeScript, Fastify, Prisma, `@napi-rs/canvas` 1.0.8, `pdfjs-dist` (font + testlerde metin okuma), `node:test` + `tsx`.

**Spec:** `docs/superpowers/specs/2026-11-18-pdf-inventory-design.md`

## Global Constraints

- Yeni npm bağımlılığı yok.
- Font: `pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf` ve `-Bold.ttf`, yolu `createRequire(import.meta.url).resolve("pdfjs-dist/package.json")` ile bulunur.
- Dosya adı `buray-belge-envanteri-YYYY-MM-DD.pdf`, `Content-Type: application/pdf`.
- Başlık "Buray Belge Envanteri"; alt başlık "Oluşturulma: GG.AA.YYYY SS:DD (İstanbul) · Hazırlayan: <ad> · Toplam N belge"; altbilgi "Sayfa x / y".
- Sütunlar sırasıyla: Sıra · Belge No · Başlık · Tür · Ortak Alan · Durum · Gizlilik · Belge Tarihi · Geçerlilik · Sürüm.
- Durum/gizlilik etiketleri `server/access/catalog.ts` içindeki `documentStatusLabels` / `confidentialityLabels`.
- Boş envanter metni: "Görüntüleyebileceğiniz belge bulunmuyor."
- Denetim kaydı `objectName: "Belge envanteri PDF"`.
- 50k belge ölçek testinin süre (< 60 sn) ve bellek (heap < 96 MiB, RSS < 192 MiB) bütçeleri değişmez.
- Geçici dosyanın iç adı `manifest.json` kalır (yetim temizleme güvenlik kodu bu adı bekliyor; dışarıya hiç görünmez).
- Commit yalnız kullanıcı isteyince.

## Review Focus

- Boş/eksik alanlar (belge tarihi boş, güncel sürüm yok) → hücrede "—", hata yok.
- Başlıkta satır sonu/sekme/kontrol karakteri → tek satıra boşlukla düzleştirilir.
- Boşluksuz çok uzun kelime (ör. 300 karakterlik dosya kodu) → hücre genişliğinde "…" ile kesilir, taşmaz.
- Sayılan toplam ile çizilen satır sayısı uyuşmazsa → PDF verilmez, hata fırlatılır (yarım envanter yok).
- Sayfa sınırında tam dolu son sayfa (toplam = sayfa başı satır × k) → fazladan boş sayfa yok.

---

### Task 1: PDF tablo çizici

**Files:**
- Create: `server/dms/inventory-pdf.ts`
- Test: `tests/unit/dms-inventory-pdf.test.ts`

**Interfaces:**
- Produces:
  - `export type InventoryRow = { number: string; title: string; type: string; spaceName: string; status: DocumentStatusValue; confidentiality: ConfidentialityValue; documentDate: string; expiry: string; versionSequence: number | null }`
  - `export const inventoryRowsPerPage: number`
  - `export function createInventoryPdf(meta: { exportedAt: Date; exporterName: string; total: number }): { addRow(row: InventoryRow): void; finish(): Buffer }`

- [ ] **Step 1: Failing testleri yaz** (`pdfjs-dist/legacy/build/pdf.mjs` ile her sayfanın metni birleştirilip okunur)
  - `renders Turkish header, labels and formatted cells`: total 1; satır `{ number: "KLT-001", title: "İş güvenliği öğrenim çizelgesi", type: "Prosedür", spaceName: "Kalite", status: "APPROVED", confidentiality: "INTERNAL", documentDate: "2026-10-01", expiry: "2027-10-01", versionSequence: 3 }`, exportedAt `2026-11-18T11:30:00Z`, exporterName "Sistem Yöneticisi". Metin şunları içerir: "Buray Belge Envanteri", "18.11.2026 14:30", "Sistem Yöneticisi", "Toplam 1 belge", "İş güvenliği öğrenim çizelgesi", "Onaylandı", "Birim içi", "01.10.2026", "01.10.2027", "v3", "Sayfa 1 / 1".
  - `paginates without trailing empty page`: total = `inventoryRowsPerPage` → 1 sayfa; total = `inventoryRowsPerPage + 1` → 2 sayfa, son sayfada "Sayfa 2 / 2".
  - `truncates long and unbroken text`: başlık `"A".repeat(300)` → metin 300 A'yı içermez, "…" içerir; başlık `"Satır\nsonu\tvar"` → "Satır sonu var".
  - `shows dash for missing values`: documentDate "", versionSequence null → "—".
  - `renders empty inventory`: total 0, satır yok → 1 sayfa, "Görüntüleyebileceğiniz belge bulunmuyor.", "Toplam 0 belge".
  - `rejects row count mismatch`: total 2, 1 satır → `finish()` fırlatır; total 0'a satır eklemek → `addRow` fırlatır.

- [ ] **Step 2: Çalıştır, başarısız olduğunu gör**
  Run: `npx tsx --test tests/unit/dms-inventory-pdf.test.ts`
  Expected: FAIL (modül yok)

- [ ] **Step 3: `server/dms/inventory-pdf.ts` yaz**
  Sayfa 842×595 pt; sabit satır yüksekliği; `inventoryRowsPerPage = Math.floor(tablo alanı / satır yüksekliği)`. Toplam sayfa `max(1, ceil(total / inventoryRowsPerPage))`. Her sayfada başlık + sütun başlıkları + altbilgi. Fontlar modül yüklenirken bir kez `GlobalFonts.registerFromPath` ile kaydedilir. Kısaltma: `measureText` ile sığana kadar kırp + "…". Saat `Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul" })`. `addRow` sayfa dolunca `endPage` + yeni `beginPage`.

- [ ] **Step 4: Testleri geçir**
  Run: `npx tsx --test tests/unit/dms-inventory-pdf.test.ts` → PASS

### Task 2: Envanter servisi ve route PDF'e geçer

**Files:**
- Modify: `server/services/document-manifest.ts` (JSON yazan bloklar, satır 34-84)
- Modify: `server/dms/manifest-file.ts` (`append(value: string | Uint8Array)`)
- Modify: `server/routes/documents.ts:221-252`
- Modify tests: `tests/integration/document-manifest.test.ts`, `tests/integration/document-lifecycle.test.ts:245-250`, `tests/integration/document-review-regressions.test.ts:77-79`, `tests/integration/document-search.test.ts:205-218`, `tests/fixtures/document-manifest-child.ts`
- Create: `tests/support/pdf-text.ts`

**Interfaces:**
- Consumes: Task 1 `createInventoryPdf`, `InventoryRow`.
- Produces:
  - `prepareDocumentManifest(userId, signal)` dönüşü: `{ documents: number; spaces: number; exportedAt: string; digest: string; bytes: number; path: string; stream; dispose; validateVisibility }` (`versions` alanı kalkar).
  - `tests/support/pdf-text.ts`: `export async function pdfText(data: Uint8Array): Promise<{ pages: number; text: string }>`

- [ ] **Step 1: Testleri PDF'e göre güncelle (önce başarısız olacaklar)**
  - lifecycle: `content-type` `application/pdf`, gövde `%PDF-` ile başlar, `pdfText` içinde belgenin başlığı ve numarası geçer, `storage` kelimesi/depolama yolu geçmez.
  - manifest: `.json().documents` boş kontrolleri → `pdfText(...).text` "Görüntüleyebileceğiniz belge bulunmuyor." içerir; 128 KB satır sınırı (413) testi kaldırılır; dosya boyutu/denetim hatası/temizlik kontrolleri aynen kalır.
  - review-regressions: `exported` 200 ve `application/pdf`; `validateVisibility` → `DOCUMENT_EXPORT_CHANGED` kısmı aynen kalır.
  - child fixture: JSON.parse yerine `manifest.documents === 50000`, `manifest.spaces === 1`, dosya `%PDF-` ile başlar; `pdfText` ile ilk ve son sayfa sayısı `ceil(50000 / inventoryRowsPerPage)`.
  - search: `content-length > 30_000_000` eşiği → `> 1_000_000`; diğer bütçe ve iptal/kapatma kontrolleri aynen.

- [ ] **Step 2: Servisi değiştir**
  Görünürlük tablosu ve `identity` özeti aynen. Transaction içinde: `SELECT count(*)` ve `count(DISTINCT spaceId)`; kullanıcının `displayName`'i; partiler (25 satır, mevcut `(createdAt, id)` keyset) için `Document` + `SharedSpace.name` + güncel `DocumentVersion.sequence` tek sorguda; her satır `addRow`; sonda `file.append(pdf.finish())` + `file.finish()`. JSON'a özgü `rowBytes` kontrolleri kaldırılır, `manifestLimits.rowBytes` başka yerde kullanılmıyorsa sabitten silinir.

- [ ] **Step 3: Route'u değiştir**
  `Content-Type: application/pdf`, dosya adı `.pdf`, denetim `objectName: "Belge envanteri PDF"`, metadata'dan `versions` çıkar.

- [ ] **Step 4: Testleri çalıştır**
  Önizleme sunucusunu durdur (aynı portlar), sonra:
  Run: `npm run test:local -- --skip-e2e` → tüm entegrasyon testleri PASS
  Run: `npx tsx --test tests/unit/*.test.ts` → PASS

### Task 3: Arayüz, e2e ve belgeler

**Files:**
- Modify: `app/dms/documents-view.tsx:251` (title: "Belge listesini PDF olarak indirir")
- Modify: `tests/e2e/documents.spec.ts:181-188`
- Modify: `docs/document-management.md` (satır 9, 32, 103 ve 243-244'teki "JSON envanter" ifadeleri → "PDF envanter")

- [ ] **Step 1: e2e'yi güncelle** — dosya adı `/^buray-belge-envanteri-\d{4}-\d{2}-\d{2}\.pdf$/`, `pdfText` içinde `title` geçer.
- [ ] **Step 2: Arayüz title'ı ve belgeleri güncelle.**
- [ ] **Step 3: Doğrula** — `npm run lint` PASS; Playwright tarayıcısı varsa `npm run test:e2e -- tests/e2e/documents.spec.ts` PASS; önizlemeyi yeniden başlatıp "Envanteri indir" ile PDF'in indiğini ve açıldığını gör.
