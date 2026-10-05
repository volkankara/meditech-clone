// Tarayıcı tarafı belge işleme motorlarını (PDF.js worker, Tesseract.js worker/çekirdek ve Türkçe/İngilizce
// OCR dil verileri) public/processors altına hazırlar. Motorlar aynı origin'den sunulur; belge içeriği
// üçüncü taraf servise gönderilmez. Dil verileri yalnız eksikse jsDelivr üzerinden indirilir.
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = path.resolve("public/processors");
const languageSource = "https://cdn.jsdelivr.net/npm/@tesseract.js-data";

await fs.mkdir(path.join(root, "core"), { recursive: true });
await fs.mkdir(path.join(root, "lang"), { recursive: true });
await fs.copyFile(require.resolve("pdfjs-dist/build/pdf.worker.min.mjs"), path.join(root, "pdf.worker.min.mjs"));
await fs.copyFile(require.resolve("tesseract.js/dist/worker.min.js"), path.join(root, "worker.min.js"));

const tesseractRequire = createRequire(require.resolve("tesseract.js"));
const coreDirectory = path.dirname(tesseractRequire.resolve("tesseract.js-core/package.json"));
for (const name of await fs.readdir(coreDirectory)) {
  if (/-lstm\.wasm\.js$/.test(name)) await fs.copyFile(path.join(coreDirectory, name), path.join(root, "core", name));
}

for (const language of ["tur", "eng"]) {
  const target = path.join(root, "lang", `${language}.traineddata.gz`);
  try {
    await fs.stat(target);
    continue;
  } catch {
    // Dil verisi yok; indirilecek.
  }
  const response = await fetch(`${languageSource}/${language}/4.0.0_best_int/${language}.traineddata.gz`);
  if (!response.ok) throw new Error(`OCR dil verisi indirilemedi (${language}): HTTP ${response.status}`);
  await fs.writeFile(target, new Uint8Array(await response.arrayBuffer()));
}

console.log("PDF worker, OCR çalışma zamanı ve Türkçe/İngilizce dil verileri public/processors altında hazır.");
