import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { createWorker, type Worker } from "tesseract.js";
import { validateExtractedPages, type ValidatedPage } from "./domain.js";

/** Executed only in the bounded child process. No document content is sent to remote services. */
export async function extractServerText(bytes: Buffer, mime: string, languagePath: string): Promise<{ pages: ValidatedPage[]; processor: string }> {
  let ocr: Worker | undefined;
  const recognize = async (image: Buffer) => {
    ocr ??= await createWorker(["tur", "eng"], 1, { langPath: path.resolve(languagePath), cacheMethod: "none", errorHandler: () => undefined });
    const { data } = await ocr.recognize(image);
    return { text: data.text, confidence: data.confidence };
  };
  try {
    let pages: Array<{ text: string; confidence?: number }>;
    if (mime === "text/plain" || mime === "text/csv") {
      pages = bytes.toString("utf8").split("\f").map((text) => ({ text }));
    } else if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
      const { extractRawText } = await import("mammoth");
      pages = [{ text: (await extractRawText({ buffer: bytes })).value }];
    } else if (mime.startsWith("image/")) {
      pages = [await recognize(bytes)];
    } else if (mime === "application/pdf") {
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
      try {
        const document = await task.promise;
        if (document.numPages > 1000) throw new Error("Belge 1.000 sayfa sınırını aşıyor.");
        pages = [];
        for (let number = 1; number <= document.numPages; number++) {
          const page = await document.getPage(number);
          const content = await page.getTextContent();
          const text = content.items.map((item) => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("");
          if (text.replace(/\s/g, "").length >= 15) pages.push({ text });
          else {
            const original = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: Math.min(2, 2400 / Math.max(original.width, original.height)) });
            const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
            await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D, viewport }).promise;
            pages.push(await recognize(canvas.toBuffer("image/png")));
          }
          page.cleanup();
        }
      } finally { await task.destroy(); }
    } else throw new Error("Desteklenmeyen belge türü.");
    return { pages: validateExtractedPages(pages), processor: "server:pdfjs-mammoth-tesseract:tur+eng" };
  } finally { if (ocr) await ocr.terminate(); }
}
