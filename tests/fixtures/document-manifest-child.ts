import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { inventoryRowsPerPage } from "../../server/dms/inventory-pdf.js";
import { prepareDocumentManifest } from "../../server/services/document-manifest.js";
import { prisma } from "../../server/lib/prisma.js";
import { pdfText } from "../support/pdf-text.js";

const baseline = process.memoryUsage(); let peakRss = baseline.rss; let peakHeap = baseline.heapUsed;
const sample = () => { const memory = process.memoryUsage(); peakRss = Math.max(peakRss, memory.rss); peakHeap = Math.max(peakHeap, memory.heapUsed); };
const timer = setInterval(sample, 10); const start = performance.now();
let manifest: Awaited<ReturnType<typeof prepareDocumentManifest>> | undefined;
try {
  manifest = await prepareDocumentManifest(process.env.MANIFEST_TEST_USER!);
  await manifest.validateVisibility(); sample(); clearInterval(timer);
  const ms = Math.round(performance.now() - start);
  // Parsing is QA only; it is deliberately outside the measured export phase and never happens in the API.
  assert.equal(manifest.documents, 50000); assert.equal(manifest.spaces, 1);
  const pageCount = Math.ceil(50000 / inventoryRowsPerPage);
  const pdf = await pdfText(await readFile(manifest.path), [1, pageCount]);
  assert.equal(pdf.pages, pageCount);
  assert.ok(pdf.pageTexts[0].includes("Toplam 50000 belge") && pdf.pageTexts[0].includes(`Sayfa 1 / ${pageCount}`));
  assert.ok(pdf.pageTexts.at(-1)!.includes("50000") && pdf.pageTexts.at(-1)!.includes(`Sayfa ${pageCount} / ${pageCount}`));
  const path = manifest.path; await manifest.dispose(); await assert.rejects(stat(path), { code: "ENOENT" });
  process.send?.({ ok: true, documents: manifest.documents, spaces: manifest.spaces, bytes: manifest.bytes, ms, rssGrowth: peakRss - baseline.rss, heapGrowth: peakHeap - baseline.heapUsed });
} catch (error) { process.send?.({ ok: false, error: String(error) }); process.exitCode = 1; }
finally { clearInterval(timer); await manifest?.dispose(); await prisma.$disconnect(); }
