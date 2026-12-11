/**
 * Test yardımcısı: PDF'in sayfa sayısını ve sayfa metinlerini döndürür. `only` verilirse yalnız o sayfalar
 * (1 tabanlı) okunur; diğerlerinin metni boş kalır. `text` okunan sayfaların "\n" ile birleşimidir.
 */
export async function pdfText(data: Uint8Array, only?: number[]): Promise<{ pages: number; text: string; pageTexts: string[] }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0 });
  const document = await task.promise;
  try {
    const pageTexts: string[] = [];
    for (let number = 1; number <= document.numPages; number++) {
      if (only && !only.includes(number)) { pageTexts.push(""); continue; }
      const content = await (await document.getPage(number)).getTextContent();
      pageTexts.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" ").replace(/\s+/g, " "));
    }
    return { pages: document.numPages, text: pageTexts.filter(Boolean).join("\n"), pageTexts };
  } finally { await task.destroy(); }
}
