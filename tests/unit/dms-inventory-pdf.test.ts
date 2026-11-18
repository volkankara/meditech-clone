import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { createInventoryPdf, inventoryRowsPerPage, type InventoryRow } from "../../server/dms/inventory-pdf.js";
import { pdfText } from "../support/pdf-text.js";

const meta = (total: number) => ({ exportedAt: new Date("2026-11-18T11:30:00Z"), exporterName: "Sistem Yöneticisi", total });
const row = (overrides: Partial<InventoryRow> = {}): InventoryRow => ({
  number: "KLT-001", title: "İş güvenliği öğrenim çizelgesi", type: "Prosedür", spaceName: "Kalite", status: "APPROVED",
  confidentiality: "INTERNAL", documentDate: "2026-10-01", expiry: "2027-10-01", versionSequence: 3, ...overrides,
});
const render = (total: number, rows: InventoryRow[]) => {
  const pdf = createInventoryPdf(meta(total));
  for (const item of rows) pdf.addRow(item);
  return pdf.finish();
};

test("envanter PDF'i Türkçe başlık, etiket ve biçimlenmiş hücreleri içerir", async () => {
  const { pages, text } = await pdfText(render(1, [row()]));
  assert.equal(pages, 1);
  for (const expected of ["Buray Belge Envanteri", "18.11.2026 14:30", "Sistem Yöneticisi", "Toplam 1 belge", "KLT-001", "İş güvenliği öğrenim çizelgesi", "Prosedür", "Kalite", "Onaylandı", "Birim içi", "01.10.2026", "01.10.2027", "v3", "Sayfa 1 / 1"]) {
    assert.ok(text.includes(expected), `${expected} PDF metninde olmalı: ${text}`);
  }
});

test("tam dolu son sayfadan sonra boş sayfa açılmaz, fazlası yeni sayfaya geçer", async () => {
  assert.ok(inventoryRowsPerPage > 5);
  const full = Array.from({ length: inventoryRowsPerPage }, (_, index) => row({ number: `NO-${index + 1}` }));
  assert.equal((await pdfText(render(full.length, full))).pages, 1);
  const overflow = [...full, row({ number: "SON-SATIR" })];
  const result = await pdfText(render(overflow.length, overflow));
  assert.equal(result.pages, 2);
  assert.ok(result.pageTexts[1].includes("SON-SATIR"));
  assert.ok(result.pageTexts[1].includes("Sayfa 2 / 2"));
  assert.ok(result.pageTexts[0].includes("Sayfa 1 / 2"));
});

test("uzun ve boşluksuz metin hücrede kısaltılır, satır sonları düzleştirilir", async () => {
  const long = (await pdfText(render(1, [row({ title: "A".repeat(300) })]))).text;
  assert.ok(!long.includes("A".repeat(300)));
  assert.ok(long.includes("…"));
  const flattened = (await pdfText(render(1, [row({ title: "Satır\nsonu\tvar" })]))).text;
  assert.ok(flattened.includes("Satır sonu var"), flattened);
});

test("belge numarası kısaltılmadan önce küçültülerek sığdırılır", async () => {
  const number = "KLT-PRS-2026-BURAY-000123";
  const { text } = await pdfText(render(3, [row({ number }), row({ number }), row({ number: "KISA-1" })]));
  assert.equal(text.split(number).length - 1, 2, text);
  assert.ok(text.includes("KISA-1"), text);
});

test("ölçüm önbelleği Türkçe ve ligatür içeren uzun başlığı hücre içinde tutar", async () => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(render(1, [row({ title: "AV To fi Ğğ Çç Öö Şş Üü İı ".repeat(20) })])), verbosity: 0 });
  try {
    const document = await task.promise;
    const content = await (await document.getPage(1)).getTextContent();
    const title = content.items.find((item) => "str" in item && item.str.startsWith("AV To"));
    assert.ok(title && "str" in title);
    assert.ok(title.str.endsWith("…"), title.str);
    assert.ok(title.transform[4] + title.width <= 334.5, "Truncated title must stay inside its column.");
  } finally { await task.destroy(); }
});

test("fontun çizemediği karakterler sessizce kaybolmaz, görünür ? işaretine dönüşür", async () => {
  const { text } = await pdfText(render(1, [row({ title: "Rapor 你好 😀 son" })]));
  assert.ok(text.includes("Rapor ?? ? son"), text);
  assert.ok(!text.includes("\0"), "Boş glif kutusu kalmamalı.");
});

test("modül yüklenince yerel canvas yüklenmez; ilk PDF'te yüklenir", () => {
  const script = `
    import { createRequire } from "node:module";
    const loaded = () => Object.keys(createRequire(import.meta.url).cache).some((key) => key.includes("@napi-rs"));
    const { createInventoryPdf } = await import(${JSON.stringify(new URL("../../server/dms/inventory-pdf.ts", import.meta.url).href)});
    const before = loaded();
    createInventoryPdf({ exportedAt: new Date(), exporterName: "x", total: 0 }).finish();
    console.log(JSON.stringify({ before, after: loaded() }));`;
  const output = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(output.trim().split("\n").at(-1)!), { before: false, after: true });
});

test("eksik tarih ve sürüm tire ile gösterilir", async () => {
  const { text } = await pdfText(render(1, [row({ documentDate: "", expiry: "", versionSequence: null })]));
  assert.ok(text.includes("—"));
  assert.ok(!text.includes("v3"));
});

test("boş envanter tek sayfada bilgilendirme gösterir", async () => {
  const { pages, text } = await pdfText(render(0, []));
  assert.equal(pages, 1);
  assert.ok(text.includes("Görüntüleyebileceğiniz belge bulunmuyor."));
  assert.ok(text.includes("Toplam 0 belge"));
  assert.ok(text.includes("Sayfa 1 / 1"));
});

test("uzun hazırlayan adı sayfaya sığdırılır ve toplam belge sayısını gizlemez", async () => {
  const exporterName = "W".repeat(120);
  const { text } = await pdfText(createInventoryPdf({ ...meta(0), exporterName }).finish());
  assert.ok(!text.includes(exporterName));
  assert.ok(text.includes("… · Toplam 0 belge"), text);
});

test("sayılan toplam ile çizilen satırlar uyuşmazsa yarım envanter verilmez", () => {
  const short = createInventoryPdf(meta(2)); short.addRow(row());
  assert.throws(() => short.finish());
  const empty = createInventoryPdf(meta(0));
  assert.throws(() => empty.addRow(row()));
});
