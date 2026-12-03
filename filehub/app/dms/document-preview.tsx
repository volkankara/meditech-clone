"use client";

/* eslint-disable @next/next/no-img-element -- Önizleme görseli yetkili API'den aynı origin ile gelir; next/image kullanılmaz. */

import { ChevronLeft, ChevronRight, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { loadPdfJs } from "./processing";
import type { PageRow } from "./shared";

// Üst bileşen, sürüm veya başlangıç sayfası değiştiğinde bu bileşeni `key` ile yeniden bağlar;
// bu yüzden başlangıç durumu prop'lardan alınır ve effect'ler yalnız dış kaynakla (PDF.js) eşitleme yapar.
export function DocumentPreview({ url, mime, pages, start = 1 }: { url: string; mime: string; pages: PageRow[]; start?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [page, setPage] = useState(start);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(mime === "application/pdf");
  const [pdf, setPdf] = useState<{ url: string; document: PDFDocumentProxy } | null>(null);
  const count = pdf?.url === url ? pdf.document.numPages : 0;

  useEffect(() => {
    if (mime !== "application/pdf") return;
    let live = true;
    let loadingTask: { destroy: () => Promise<void> } | null = null;
    loadPdfJs()
      .then((pdfjs) => {
        const task = pdfjs.getDocument({ url, useSystemFonts: true, withCredentials: true });
        loadingTask = task;
        return task.promise;
      })
      .then((document) => {
        if (!live) return;
        setPdf({ url, document });
        setLoading(false);
      })
      .catch(() => {
        if (!live) return;
        setError("Önizleme oluşturulamadı. Orijinal dosyayı indirebilirsiniz.");
        setLoading(false);
      });
    return () => {
      live = false;
      // Yükleme görevi yok edilince belge nesnesi de serbest kalır.
      void loadingTask?.destroy();
    };
  }, [url, mime]);

  useEffect(() => {
    if (!pdf || pdf.url !== url) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    let live = true;
    let render: RenderTask | null = null;
    pdf.document.getPage(page)
      .then((pdfPage) => {
        if (!live) return;
        setLoading(true);
        const viewport = pdfPage.getViewport({ scale: 1.2 });
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        render = pdfPage.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport });
        return render.promise;
      })
      .catch((renderError: { name?: string }) => {
        if (live && renderError?.name !== "RenderingCancelledException") setError("Bu sayfa görüntülenemedi.");
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      render?.cancel();
    };
  }, [pdf, url, page]);

  return <div className="dms-preview">
    {error && <p role="alert" className="dms-notice error">{error}</p>}
    {mime === "application/pdf" ? <>
      <div className="dms-preview-toolbar">
        <button type="button" className="secondary-button" disabled={page <= 1} aria-label="Önceki sayfa" onClick={() => setPage((value) => value - 1)}><ChevronLeft size={16} /></button>
        <span>Sayfa {page} / {count || "…"}</span>
        <button type="button" className="secondary-button" disabled={!count || page >= count} aria-label="Sonraki sayfa" onClick={() => setPage((value) => value + 1)}><ChevronRight size={16} /></button>
        {loading && <LoaderCircle className="spin" size={16} />}
      </div>
      <canvas ref={canvasRef} className="dms-pdf-canvas" />
    </> : mime.startsWith("image/") ? <img className="dms-image-preview" src={url} alt="Belge önizlemesi" /> : <div className="dms-text-preview">
      {pages.length ? pages.map((item) => <pre key={item.number}>{item.text}</pre>) : <p>Önizleme için belgeyi işleyin. Orijinal dosya indirilebilir.</p>}
    </div>}
  </div>;
}
