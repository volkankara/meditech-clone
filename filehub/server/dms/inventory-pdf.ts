import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { PDFDocument } from "@napi-rs/canvas";
import { AppError } from "../lib/errors.js";
import { confidentialityLabels, documentStatusLabels, type ConfidentialityValue, type DocumentStatusValue } from "../access/catalog.js";

export type InventoryRow = {
  number: string; title: string; type: string; spaceName: string; status: DocumentStatusValue;
  confidentiality: ConfidentialityValue; documentDate: string; expiry: string; versionSequence: number | null;
};

const regular = "BurayEnvanterSans"; const bold = "BurayEnvanterSansBold";
const nodeRequire = createRequire(import.meta.url);
let canvasModule: typeof import("@napi-rs/canvas") | undefined;
/**
 * Yerel canvas modülü ve fontlar ilk envanterde yüklenir; API açılışı bu native modüle bağlanmaz.
 * Font pdfjs-dist içindeki Liberation Sans'tır (Türkçe dahil); bulunamazsa sistem fontuna sessizce düşülmez.
 */
function loadCanvas() {
  if (canvasModule) return canvasModule;
  const loaded = nodeRequire("@napi-rs/canvas") as typeof import("@napi-rs/canvas");
  const fontDirectory = join(dirname(nodeRequire.resolve("pdfjs-dist/package.json")), "standard_fonts");
  for (const [file, family] of [["LiberationSans-Regular.ttf", regular], ["LiberationSans-Bold.ttf", bold]]) {
    if (!loaded.GlobalFonts.registerFromPath(join(fontDirectory, file), family)) throw new AppError(500, "DOCUMENT_EXPORT_FONT_MISSING", "Envanter fontu yüklenemedi.");
  }
  return canvasModule = loaded;
}

type PdfContext = ReturnType<PDFDocument["beginPage"]>;
const page = { width: 842, height: 595, margin: 32 }; // A4 yatay, pt
const tableTop = 96; const headerHeight = 20; const rowHeight = 18; const footerTop = 560; const padding = 4;
const columns = [
  { title: "Sıra", width: 30 }, { title: "Belge No", width: 110 }, { title: "Başlık", width: 166 }, { title: "Tür", width: 80 },
  { title: "Ortak Alan", width: 92 }, { title: "Durum", width: 74 }, { title: "Gizlilik", width: 60 },
  { title: "Belge Tarihi", width: 60 }, { title: "Geçerlilik", width: 60 }, { title: "Sürüm", width: 46 },
] as const;
const colors = { ink: "#0f1b2d", muted: "#5b6577", line: "#d5dae3", stripe: "#f3f5f8", header: "#0f1b2d", headerText: "#ffffff" };

export const inventoryRowsPerPage = Math.floor((footerTop - 12 - (tableTop + headerHeight)) / rowHeight);

// Liberation Sans'ın gerçekten çizdiği aralıklar (pdfjs ile geri okunarak ölçüldü). Dışındakiler boş kutu yerine "?" olur.
const drawable = /[\u0020-\u007e\u00a1-\u00ac\u00ae-\u00b4\u00b6-\u017f\u0192\u01fa-\u01ff\u0218-\u021b\u02c6\u02c7\u02c9\u02d8-\u02dd\u0384-\u038a\u038c\u038e-\u03a1\u03a3-\u03ce\u0400-\u045f\u0472\u0473\u0490\u0491\u1e80-\u1e85\u1ef2\u1ef3\u2010\u2011\u2013-\u2015\u2017-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a\u203c\u203e\u2044\u20a3\u20a4\u20a7\u20ac\u2105\u2113\u2116\u2122\u212e\u2190-\u2195\u21a8\u2202\u2206\u220f\u2211\u2212\u221a\u221e\u221f\u2229\u222b\u2248\u2260\u2261\u2264\u2265]/u;
const clean = (value: string) => Array.from(value.replace(/[\p{Cc}\s]+/gu, " ").replaceAll("₺", "TL").trim(), (character) => drawable.test(character) ? character : "?").join("");
const dash = "—";
const glyphWidths = new Map<string, Map<string, number>>();
// Kerning is disabled for this fixed-width table, so glyph advances can be
// reused instead of asking the native engine to measure each complete cell.
function textWidth(context: PdfContext, text: string) {
  const font = context.font;
  let widths = glyphWidths.get(font);
  if (!widths) {
    if (glyphWidths.size >= 64) glyphWidths.clear();
    glyphWidths.set(font, widths = new Map());
  }
  let width = 0;
  for (const character of text) {
    let advance = widths.get(character);
    if (advance === undefined) { advance = context.measureText(character).width; widths.set(character, advance); }
    width += advance;
  }
  return width;
}
function formatDay(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  return match ? `${match[3]}.${match[2]}.${match[1]}` : clean(value) || dash;
}
function formatMoment(value: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(value).map((part) => [part.type, part.value]));
  return `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute}`;
}
/** Hücreye sığmayan metni ikili aramayla kısaltır; 50k satırda karakter karakter ölçmekten kaçınır. */
function fit(context: PdfContext, text: string, width: number, measured = textWidth(context, text)) {
  if (measured <= width) return text;
  let low = 0; let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (textWidth(context, `${text.slice(0, middle).trimEnd()}…`) <= width) low = middle; else high = middle - 1;
  }
  return `${text.slice(0, low).trimEnd()}…`;
}

/** Satırları A4 yatay tabloya çizer; toplam önceden bilindiği için "Sayfa x / y" ilk sayfadan doğru yazılır. */
export function createInventoryPdf(meta: { exportedAt: Date; exporterName: string; total: number }) {
  const pageCount = Math.max(1, Math.ceil(meta.total / inventoryRowsPerPage));
  const document = new (loadCanvas().PDFDocument)({ title: "Buray Belge Envanteri", creator: "Buray File Hub", producer: "Buray File Hub" });
  const subtitlePrefix = `Oluşturulma: ${formatMoment(meta.exportedAt)} (İstanbul) · Hazırlayan: `;
  const exporterName = clean(meta.exporterName) || dash;
  const subtitleSuffix = ` · Toplam ${meta.total} belge`;
  // Cache only a bounded set of fitted cells within this export. Repeated labels
  // otherwise trigger hundreds of thousands of native font measurements.
  const fittedCells = columns.map(() => new Map<string, { text: string; fontSize: number }>());
  let context: PdfContext; let pageNumber = 0; let rowsOnPage = 0; let added = 0;

  const openPage = () => {
    context = document.beginPage(page.width, page.height); pageNumber++; rowsOnPage = 0;
    context.textBaseline = "middle";
    context.fontKerning = "none";
    context.fillStyle = colors.ink; context.font = `18px ${bold}`; context.fillText("Buray Belge Envanteri", page.margin, 48);
    context.fillStyle = colors.muted; context.font = `9px ${regular}`;
    const nameWidth = page.width - page.margin * 2 - textWidth(context, subtitlePrefix + subtitleSuffix);
    context.fillText(subtitlePrefix + fit(context, exporterName, nameWidth) + subtitleSuffix, page.margin, 70);
    context.fillStyle = colors.header; context.fillRect(page.margin, tableTop, page.width - page.margin * 2, headerHeight);
    context.fillStyle = colors.headerText; context.font = `8.5px ${bold}`;
    let x = page.margin;
    for (const column of columns) { context.fillText(fit(context, column.title, column.width - padding * 2), x + padding, tableTop + headerHeight / 2); x += column.width; }
    context.fillStyle = colors.muted; context.font = `8px ${regular}`;
    const footer = `Sayfa ${pageNumber} / ${pageCount}`;
    context.fillText(footer, page.width - page.margin - textWidth(context, footer), footerTop + 12);
    context.fillText("Buray File Hub · Yalnız hazırlayanın görme yetkisi olan belgeleri içerir.", page.margin, footerTop + 12);
    context.font = `8.5px ${regular}`;
  };
  openPage();

  return {
    addRow(row: InventoryRow) {
      if (added >= meta.total) throw new Error("Envanter satır sayısı hazırlanan toplamı aşıyor.");
      if (rowsOnPage === inventoryRowsPerPage) { document.endPage(); openPage(); }
      const top = tableTop + headerHeight + rowsOnPage * rowHeight;
      if (rowsOnPage % 2 === 1) { context.fillStyle = colors.stripe; context.fillRect(page.margin, top, page.width - page.margin * 2, rowHeight); }
      context.fillStyle = colors.line; context.fillRect(page.margin, top + rowHeight - 0.5, page.width - page.margin * 2, 0.5);
      added++; rowsOnPage++;
      const cells = [
        String(added), clean(row.number) || dash, clean(row.title) || dash, clean(row.type) || dash, clean(row.spaceName) || dash,
        documentStatusLabels[row.status] ?? row.status, confidentialityLabels[row.confidentiality] ?? row.confidentiality,
        formatDay(row.documentDate), formatDay(row.expiry), row.versionSequence === null ? dash : `v${row.versionSequence}`,
      ];
      context.fillStyle = colors.ink;
      let x = page.margin;
      cells.forEach((cell, index) => {
        const width = columns[index].width - padding * 2;
        // Belge numarası envanterin anahtarıdır: kesmeden önce yazıyı 6 pt'ye kadar küçült.
        // Metin genişliği punto ile doğrusal ölçeklenir: tek ölçümle sığan puntoyu bul.
        const cache = fittedCells[index];
        let fitted = cache.get(cell);
        if (!fitted) {
          const measured = textWidth(context, cell);
          const fontSize = index === 1 && measured > width ? Math.max(6, Math.floor((8.5 * width / measured) * 10) / 10) : 8.5;
          if (fontSize !== 8.5) context.font = `${fontSize}px ${regular}`;
          fitted = { text: fit(context, cell, width, measured * fontSize / 8.5), fontSize };
          if (cache.size >= 256) cache.clear();
          cache.set(cell, fitted);
        } else if (fitted.fontSize !== 8.5) context.font = `${fitted.fontSize}px ${regular}`;
        context.fillText(fitted.text, x + padding, top + rowHeight / 2); x += columns[index].width;
        if (fitted.fontSize !== 8.5) context.font = `8.5px ${regular}`;
      });
    },
    finish(): Buffer {
      if (added !== meta.total) throw new Error("Envanter satır sayısı hazırlanan toplamla uyuşmuyor.");
      if (meta.total === 0) {
        context.fillStyle = colors.muted; context.font = `11px ${regular}`;
        context.fillText("Görüntüleyebileceğiniz belge bulunmuyor.", page.margin, tableTop + headerHeight + 28);
      }
      document.endPage();
      return document.close();
    },
  };
}
