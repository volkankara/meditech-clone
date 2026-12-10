// Isolated quality acceptance with the project's embedded PostgreSQL and Nextcloud test double.
import path from "node:path";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";

const local = path.resolve(".local");
await mkdir(local, { recursive: true });
const dir = await mkdtemp(path.join(local, "quality-acceptance-"));
process.env.FILEHUB_LOCAL_PG_DIR = path.join(dir, "postgres");
process.env.FILEHUB_LOCAL_NEXTCLOUD_STATE_PATH = path.join(dir, "storage.json");
const { cli, runStep, startStack } = await import("./local-stack.mjs");
const stack = await startStack({
  seed: false, reset: false, web: true, dmsWorker: true,
  pgPort: Number(process.env.FILEHUB_LOCAL_PG_PORT ?? 5638), apiPort: Number(process.env.FILEHUB_LOCAL_API_PORT ?? 4338),
  webPort: Number(process.env.FILEHUB_LOCAL_WEB_PORT ?? 3238), nextcloudPort: Number(process.env.FILEHUB_LOCAL_NEXTCLOUD_PORT ?? 8338),
  adminUsername: "quality.test.admin", adminPassword: randomBytes(24).toString("hex"),
});
try {
  await runStep("quality-admin", [cli.tsx, "server/scripts/create-admin.ts", stack.settings.adminUsername, "Kalite Test Yöneticisi", stack.settings.adminPassword], stack.env);
  await runStep("quality-integration", [cli.tsx, "--test", "--test-concurrency=1",
    "tests/integration/quality-finding-migration.test.ts", "tests/integration/audit-plan-migration.test.ts", "tests/integration/complaint-erp.test.ts"], stack.env, { echo: true });
  await runStep("quality-browser", [cli.playwright, "test", "tests/e2e/quality.spec.ts", "tests/e2e/audit-program.spec.ts", "tests/e2e/complaints.spec.ts", "tests/e2e/quality-registers.spec.ts",
    ...process.argv.slice(2), "--output=" + path.join(dir, "browser")], {
    ...stack.env, PLAYWRIGHT_BASE_URL: stack.urls.web, E2E_ADMIN_USERNAME: stack.settings.adminUsername, E2E_ADMIN_PASSWORD: stack.settings.adminPassword,
  }, { echo: true });
} finally { await stack.stop(); }

// On failure Playwright's traces stay alongside the isolated fixture for diagnosis.
const tempPath = await realpath(dir);
if (path.dirname(tempPath) !== await realpath(local) || !path.basename(tempPath).startsWith("quality-acceptance-")) {
  throw new Error("Geçici test klasörü doğrulanamadı.");
}
await rm(tempPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });

