// Owns an isolated local-stack slot. No live service URL or credential is used.
import { runStep, startStack } from "./local-stack.mjs";

if (process.argv.length > 2) throw new Error("Bu yerel kontrol ek argüman kabul etmez.");
const controller = new AbortController();
const interrupt = () => controller.abort(new Error("Yerel production sınır kontrolü iptal edildi."));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, interrupt);

let stack;
try {
  console.log(`Runtime ${process.version} (${process.platform}/${process.arch}). Production sınır kontrolü yalnız projenin yerel test veritabanını ve Nextcloud test çiftini sıfırlar.`);
  stack = await startStack({ reset: true, web: false, dmsWorker: false, echo: false, signal: controller.signal });
  await runStep("production-api-worker-boundary", ["--test", "--test-concurrency=1", "tests/operations/production-api-worker-boundary.test.mjs"], {
    ...stack.env, FILEHUB_BOUNDARY_TEST_LOCAL: "true",
  }, { echo: true, signal: controller.signal });
  console.log("Yerel runtime sınır kontrolü geçti; bu sonuç dependency açığını düzeltmez veya gerçek servis kabulü yerine geçmez.");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try { await stack?.stop(); }
  finally { for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.off(signal, interrupt); }
}
