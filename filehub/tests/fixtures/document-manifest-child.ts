import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { prepareDocumentManifest } from "../../server/services/document-manifest.js";
import { prisma } from "../../server/lib/prisma.js";

const baseline = process.memoryUsage(); let peakRss = baseline.rss; let peakHeap = baseline.heapUsed;
const sample = () => { const memory = process.memoryUsage(); peakRss = Math.max(peakRss, memory.rss); peakHeap = Math.max(peakHeap, memory.heapUsed); };
const timer = setInterval(sample, 10); const start = performance.now();
let manifest: Awaited<ReturnType<typeof prepareDocumentManifest>> | undefined;
try {
  manifest = await prepareDocumentManifest(process.env.MANIFEST_TEST_USER!);
  await manifest.validateVisibility(); sample(); clearInterval(timer);
  const ms = Math.round(performance.now() - start);
  // Parsing is QA only; it is deliberately outside the measured export phase and never happens in the API.
  const body = JSON.parse(await readFile(manifest.path, "utf8")) as { documents: Array<{ id: string; spaceId: string; createdAt: string }>; versions: Array<Record<string, unknown>>; spaces: Array<{ id: string }> };
  assert.equal(body.documents.length, 50000); assert.equal(new Set(body.documents.map((row) => row.id)).size, 50000);
  assert.ok(body.documents.every((row) => row.spaceId === process.env.MANIFEST_TEST_SPACE && row.createdAt.endsWith("Z")));
  assert.equal(body.versions.length, 4002); assert.ok(body.versions.every((row) => !("storagePath" in row) && typeof row.size === "string"));
  assert.deepEqual(body.spaces.map((row) => row.id), [process.env.MANIFEST_TEST_SPACE]);
  const path = manifest.path; await manifest.dispose(); await assert.rejects(stat(path), { code: "ENOENT" });
  process.send?.({ ok: true, documents: manifest.documents, versions: manifest.versions, bytes: manifest.bytes, ms, rssGrowth: peakRss - baseline.rss, heapGrowth: peakHeap - baseline.heapUsed });
} catch (error) { process.send?.({ ok: false, error: String(error) }); process.exitCode = 1; }
finally { clearInterval(timer); await manifest?.dispose(); await prisma.$disconnect(); }
