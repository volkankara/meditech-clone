// Isolated ERP contract fixture + native worker/UI acceptance. Never reads live ERP credentials.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { cli, runStep, startStack } from "./local-stack.mjs";

const tenantId = randomUUID(), id = randomUUID();
const provider = createServer((request, response) => {
  response.setHeader("content-type", "application/json");
  if (request.method !== "GET" || request.headers.authorization !== "Bearer fixture-read-only") { response.statusCode = 401; response.end("{}"); return; }
  const pathname = new URL(request.url, "http://localhost").pathname;
  const row = { id, tenantId, name: "ERP Ray Fixture", taxNumber: "1234567890", address: "Fixture Ankara adresi" };
  response.end(JSON.stringify({ success: true, data: pathname.endsWith("/iam/me") ? { tenantId } : pathname.endsWith(`/${id}`) ? row : { data: [row] } }));
});
await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
Object.assign(process.env, { ERP_COMPANY_LOOKUP_ENABLED: "true", ERP_API_URL: `http://127.0.0.1:${provider.address().port}/api`, ERP_COMPANY_READ_TOKEN: "fixture-read-only", ERP_COMPANY_TENANT_ID: tenantId });
let stack;
try {
  stack = await startStack({ web: true, reset: true, dmsWorker: true });
  await runStep("second-delivery-e2e", [cli.playwright, "test", "tests/e2e/document-second-delivery.spec.ts", "tests/e2e/document-templates.spec.ts", "tests/e2e/server-worker.spec.ts", "tests/e2e/document-notifications.spec.ts"], { ...stack.env, PLAYWRIGHT_BASE_URL: stack.urls.web, E2E_ERP_COMPANIES: "true", E2E_ADMIN_USERNAME: stack.settings.adminUsername, E2E_ADMIN_PASSWORD: stack.settings.adminPassword }, { echo: true });
} finally {
  await stack?.stop();
  await new Promise((resolve) => provider.close(resolve));
}
