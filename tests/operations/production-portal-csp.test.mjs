import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium } from "@playwright/test";
import { stopOwnedProcess } from "../../scripts/local-processes.mjs";

test("built Node SSR portal hydrates under nonce CSP and blocks untrusted inline scripts", { timeout: 45_000 }, async (t) => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const reservation = createServer();
  await new Promise((resolve, reject) => { reservation.once("error", reject); reservation.listen(0, "127.0.0.1", resolve); });
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const child = spawn(process.execPath, ["--require", "./tests/operations/runtime-build-boundary.cjs", "scripts/start-portal.mjs", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: root, env: { ...process.env, NODE_ENV: "production", WRANGLER_WRITE_LOGS: "false" }, detached: process.platform !== "win32", stdio: "ignore",
  });
  t.after(() => stopOwnedProcess(child, { group: true, graceMs: 5000 }));
  const url = `http://127.0.0.1:${port}/`, deadline = Date.now() + 15_000;
  for (;;) {
    assert.equal(child.exitCode, null, "Production portal exited during startup");
    try { if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* bounded startup retry */ }
    assert.ok(Date.now() < deadline, "Production SSR did not become ready");
    await delay(100);
  }
  const browser = await chromium.launch({ ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage(), pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  // This is a frontend security acceptance, not a substitute for real API authentication tests.
  await page.route("**/api/**", (route) => route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Oturum gerekli." } }) }));
  await page.addInitScript(() => { window.__cspViolations = []; document.addEventListener("securitypolicyviolation", (event) => window.__cspViolations.push({ directive: event.effectiveDirective, blocked: event.blockedURI, source: event.sourceFile, line: event.lineNumber, column: event.columnNumber, sample: event.sample })); });
  const response = await page.goto(url);
  assert.equal(response.status(), 200);
  const policy = response.headers()["content-security-policy"];
  assert.match(policy, /script-src[^;]*'nonce-[^']+'/);
  assert.doesNotMatch(policy.split(";").find((value) => value.trim().startsWith("script-src")), /unsafe-inline|unsafe-eval/);
  await page.getByRole("heading", { name: "Hesabınıza Giriş Yapın", exact: true }).waitFor();
  const password = page.locator("input[name=password]");
  assert.equal(await password.getAttribute("type"), "password");
  await page.getByRole("button", { name: "Şifreyi göster", exact: true }).click();
  assert.equal(await password.getAttribute("type"), "text", "Hydrated production UI must remain interactive under CSP");
  assert.deepEqual(pageErrors, []);
  assert.deepEqual(await page.evaluate(() => window.__cspViolations), [], "Normal hydration/assets may not violate CSP");
  // Parser-inserted HTML models an injected inline script. DevTools evaluation is
  // privileged and is not a reliable model of untrusted document execution.
  await page.route(url, async (route) => {
    const upstream = await route.fetch();
    const html = await upstream.text();
    assert.ok(html.includes("</head>"));
    await route.fulfill({ response: upstream, body: html.replace("</head>", '<script>window.__untrustedInlineExecuted = true</script></head>') });
  });
  await page.reload();
  await page.getByRole("heading", { name: "Hesabınıza Giriş Yapın", exact: true }).waitFor();
  await page.waitForFunction(() => window.__cspViolations.some((row) => row.blocked === "inline" && row.directive.startsWith("script-src")), { timeout: 5000 });
  assert.equal(await page.evaluate(() => window.__untrustedInlineExecuted === true), false);
  const artifacts = path.join(root, ".local", "qa");
  await mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: path.join(artifacts, "production-portal-csp.png") });
});
