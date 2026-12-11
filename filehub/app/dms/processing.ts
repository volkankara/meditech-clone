"use client";

import type { Worker as TesseractWorker } from "tesseract.js";

// Tarayıcı tarafı metin çıkarımı: dijital PDF metni PDF.js ile, taranmış sayfalar ve görseller Tesseract ile
// (Türkçe + İngilizce), Word belgeleri Mammoth ile okunur. Motorlar ve dil verileri aynı origin'den
// (/processors) sunulur; belge içeriği üçüncü taraf servise gönderilmez.

export type ExtractedPage = { text: string; confidence?: number | null };
/** `complete` false ise yalnız ilk `maxPages` sayfa okunmuştur (yükleme öncesi belge bilgisi önerisi için). */
export type ExtractionResult = { pages: ExtractedPage[]; processor: string; complete: boolean };
export type ExtractionOptions = { maxPages?: number; signal?: AbortSignal };

const extractionLimits = { maxPages: 1000 } as const;

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function abortError(): Error {
  const error = new Error("Metin çıkarımı iptal edildi.");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

export async function loadPdfJs() {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/processors/pdf.worker.min.mjs";
  return pdfjs;
}

async function loadOcrWorker(progress: (message: string) => void): Promise<TesseractWorker> {
  progress("Türkçe OCR hazırlanıyor…");
  const { createWorker } = await import("tesseract.js");
  return createWorker(["tur", "eng"], 1, {
    workerPath: "/processors/worker.min.js",
    workerBlobURL: false,
    corePath: "/processors/core",
    langPath: "/processors/lang",
    logger: (message: { status?: string; progress?: number }) => {
      if (message.status === "recognizing text") progress(`Metin tanınıyor · %${Math.round((message.progress ?? 0) * 100)}`);
    },
  });
}

export async function extractDocumentText(file: File, progress: (message: string) => void, options: ExtractionOptions = {}): Promise<ExtractionResult> {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const signal = options.signal;
  const pageLimit = Math.max(1, Math.min(options.maxPages ?? extractionLimits.maxPages, extractionLimits.maxPages));
  const ocr: { worker: TesseractWorker | null } = { worker: null };
  // İptalde süren OCR işi beklenmeden işçi kapatılır; çağıran taraf sonucu zaten yok sayar.
  const stopOcr = () => {
    const worker = ocr.worker;
    ocr.worker = null;
    if (worker) void worker.terminate();
  };
  signal?.addEventListener("abort", stopOcr, { once: true });
  const recognize = async (image: HTMLCanvasElement | File): Promise<ExtractedPage> => {
    throwIfAborted(signal);
    ocr.worker ??= await loadOcrWorker(progress);
    const { data } = await ocr.worker.recognize(image);
    throwIfAborted(signal);
    return { text: data.text, confidence: data.confidence };
  };

  try {
    throwIfAborted(signal);
    if (extension === "txt" || extension === "csv") {
      const chunks = (await file.text()).split("\f");
      return { pages: chunks.slice(0, pageLimit).map((chunk) => ({ text: chunk })), processor: "UTF-8 metin", complete: chunks.length <= pageLimit };
    }
    if (extension === "docx") {
      progress("Word metni okunuyor…");
      const mammoth = await import("mammoth");
      const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
      return { pages: [{ text: result.value }], processor: "Word metin çıkarımı (sayfa düzeni korunmaz)", complete: true };
    }
    if (extension === "pdf") {
      const pdfjs = await loadPdfJs();
      const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true });
      const document = await task.promise;
      try {
        if (options.maxPages === undefined && document.numPages > extractionLimits.maxPages) throw new Error("Tek belgede en fazla 1.000 sayfa işlenebilir.");
        const total = Math.min(document.numPages, pageLimit);
        const pages: ExtractedPage[] = [];
        for (let index = 1; index <= total; index += 1) {
          throwIfAborted(signal);
          progress(`Sayfa ${index} / ${document.numPages} okunuyor…`);
          const page = await document.getPage(index);
          const content = await page.getTextContent();
          const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join("");
          if (text.replace(/\s/g, "").length >= 15) {
            pages.push({ text });
          } else {
            const original = page.getViewport({ scale: 1 });
            const scale = Math.min(2, 2400 / Math.max(original.width, original.height));
            const viewport = page.getViewport({ scale });
            const canvas = window.document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
            pages.push(await recognize(canvas));
            canvas.width = 0;
            canvas.height = 0;
          }
          page.cleanup();
        }
        return { pages, processor: "PDF.js / Tesseract Türkçe + İngilizce", complete: document.numPages <= pageLimit };
      } finally {
        await task.destroy();
      }
    }
    if (["png", "jpg", "jpeg", "webp"].includes(extension)) {
      return { pages: [await recognize(file)], processor: "Tesseract Türkçe + İngilizce", complete: true };
    }
    throw new Error("Bu dosya türü işlenemiyor.");
  } finally {
    signal?.removeEventListener("abort", stopOcr);
    if (ocr.worker) await ocr.worker.terminate();
  }
}
