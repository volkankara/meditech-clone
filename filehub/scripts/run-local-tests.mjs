// Yerel yığın üzerinde entegrasyon ve E2E testlerini sırayla koşturur. Docker gerektirmez.
//   node scripts/run-local-tests.mjs            # entegrasyon + E2E
//   node scripts/run-local-tests.mjs --skip-e2e # yalnız entegrasyon (web sunucusu açılmaz)
//   node scripts/run-local-tests.mjs --keep     # mevcut yerel veriyi sıfırlamadan koş
import { cli, integrationTestFiles, runStep, startStack } from "./local-stack.mjs";
import { waitForPortsReleased } from "./local-ports.mjs";

const args = process.argv.slice(2);
const skipIntegration = args.includes("--skip-integration");
const skipE2E = args.includes("--skip-e2e");
const echo = args.includes("--echo");
const split = args.find(arg=>arg.startsWith("--browser-shard="))?.slice("--browser-shard=".length);
if(split && (!/^[1-8]\/8$/.test(split) || !skipIntegration || skipE2E || args.includes("--keep")))
  throw new Error("Bağımsız tarayıcı dilimi için --skip-integration ve --browser-shard=1/8 … 8/8 gerekir.");
// Testler deterministik olsun diye yığın her koşuda sıfırdan başlar (--keep ile mevcut veri korunur).
const reset = !args.includes("--keep");
const requestedIntegration = args.filter((arg) => arg.startsWith("tests/integration/"));
if (requestedIntegration.some((file) => !integrationTestFiles().map(s => s.replaceAll("\\", "/")).includes(file))) throw new Error("Entegrasyon testi bulunamadı.");

const serverProcessing = args.includes("--server-processing");
const selectors = args.filter((argument) => argument.startsWith("--grep") || argument.startsWith("tests/e2e"));
async function runSuite({ integration, browser, shard }) {
  const stack = await startStack({ web: browser, reset, echo, dmsWorker: serverProcessing, ...(browser && !integration ? { maxSharedSpacesPerUser: Number(process.env.MAX_SHARED_SPACES_PER_USER ?? 100) } : {}) });
  try {
    if (integration) {
      console.log("[test] Entegrasyon testleri çalışıyor");
      await runStep("integration", [cli.tsx, "--test", "--test-concurrency=1", ...(requestedIntegration.length ? requestedIntegration : integrationTestFiles())], stack.env, { echo: true });
    }
    if (browser) {
      console.log("[test] E2E testleri çalışıyor", shard ?? "");
      const group = shard ? ["--shard=" + shard, "--output=.local/playwright/shard-" + shard.split("/")[0]] : [];
      await runStep("e2e", [cli.playwright, "test", ...(serverProcessing ? ["tests/e2e/server-worker.spec.ts", "tests/e2e/document-notifications.spec.ts"] : []), ...selectors, ...group], {
        ...stack.env,
        PLAYWRIGHT_BASE_URL: stack.urls.web,
        E2E_ADMIN_USERNAME: stack.settings.adminUsername,
        E2E_ADMIN_PASSWORD: stack.settings.adminPassword,
      }, { echo: true });
    }
  } finally {
    await stack.stop();
    if (reset && !skipE2E && !serverProcessing && !selectors.length) {
      const { pgPort, apiPort, nextcloudPort, webPort } = stack.settings;
      await waitForPortsReleased([
        { label: "PostgreSQL", port: pgPort }, { label: "API", port: apiPort }, { label: "Nextcloud", port: nextcloudPort },
        ...(browser ? [{ label: "Portal", port: webPort }] : []),
      ]);
    }
  }
}
try {
  if (split) { await runSuite({integration:false,browser:true,shard:split}); }
  else if (reset && !skipE2E && !serverProcessing && !selectors.length) {
    // Each group gets fresh accounts, storage, owner quotas and API counters.
    // Keep ordinary permission, quota and rate-limit checks enabled throughout.
    if (!skipIntegration) await runSuite({ integration: true, browser: false });
    const groups = 8;
    for (let i = 1; i <= groups; i++) await runSuite({ browser: true, shard: i + "/" + groups });
  } else {
    await runSuite({ integration: !skipIntegration, browser: !skipE2E });
  }
} catch (error) {
  console.error(`[test] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
