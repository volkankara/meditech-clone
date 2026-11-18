// Yerel yığın üzerinde entegrasyon ve E2E testlerini sırayla koşturur. Docker gerektirmez.
//   node scripts/run-local-tests.mjs            # entegrasyon + E2E
//   node scripts/run-local-tests.mjs --skip-e2e # yalnız entegrasyon (web sunucusu açılmaz)
//   node scripts/run-local-tests.mjs --keep     # mevcut yerel veriyi sıfırlamadan koş
import { cli, integrationTestFiles, runStep, startStack } from "./local-stack.mjs";

const args = process.argv.slice(2);
const skipIntegration = args.includes("--skip-integration");
const skipE2E = args.includes("--skip-e2e");
const echo = args.includes("--echo");
// Testler deterministik olsun diye yığın her koşuda sıfırdan başlar (--keep ile mevcut veri korunur).
const reset = !args.includes("--keep");

const serverProcessing = args.includes("--server-processing");
// Browser scenarios retain independent spaces until the suite ends; allow room for those fixtures.
const browserSpaceLimit = Number(process.env.MAX_SHARED_SPACES_PER_USER ?? 100);
let stack = await startStack({ web: !skipE2E, reset, echo, dmsWorker: serverProcessing,
  ...(skipIntegration && !skipE2E ? { maxSharedSpacesPerUser: browserSpaceLimit } : {}),
});
let failed = false;
try {
  if (!skipIntegration) {
    console.log("[test] Entegrasyon testleri çalışıyor");
    await runStep("integration", [cli.tsx, "--test", "--test-concurrency=1", ...integrationTestFiles()], stack.env, { echo: true });
  }
  if (!skipE2E) {
    // Integration fixtures can exhaust per-user space limits or change settings.
    // Each default test phase gets its own clean state; --keep still preserves data.
    if (!skipIntegration && reset) {
      await stack.stop();
      stack = await startStack({ web: true, reset: true, echo, dmsWorker: serverProcessing, maxSharedSpacesPerUser: browserSpaceLimit });
    }
    console.log("[test] E2E testleri çalışıyor");
    await runStep("e2e", [cli.playwright, "test", ...(serverProcessing ? ["tests/e2e/server-worker.spec.ts", "tests/e2e/document-notifications.spec.ts"] : []), ...args.filter((argument) => argument.startsWith("--grep") || argument.startsWith("tests/e2e"))], {
      ...stack.env,
      PLAYWRIGHT_BASE_URL: stack.urls.web,
      E2E_ADMIN_USERNAME: stack.settings.adminUsername,
      E2E_ADMIN_PASSWORD: stack.settings.adminPassword,
    }, { echo: true });
  }
} catch (error) {
  failed = true;
  console.error(`[test] ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await stack.stop();
}
process.exit(failed ? 1 : 0);
