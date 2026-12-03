import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { unzipSync } from "fflate";
import { stopOwnedProcess } from "../../scripts/local-processes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const preload = path.join(root, "tests/operations/runtime-build-boundary.cjs");
// This is a runtime acceptance, NOT an npm-audit fix, universal ESM proof or live-service acceptance.
// The real parser fork deliberately strips parent env/execArgv; its entry is tested separately below.
function guardedProcess(entry, env) {
  const child = spawn(process.execPath, ["--require", preload, "--import", "tsx", entry], {
    cwd: root, env, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output = (output + chunk.toString()).slice(-16000); });
  return { child, output: () => output };
}
async function poll(callback, description, ms = 20000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await callback();
    if (value) return value;
    assert.ok(Date.now() < deadline, `${description} did not finish within ${ms}ms`);
    await delay(100);
  }
}
async function unusedPort() {
  const server = createServer();
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function clamdProtocolFixture() {
  const sockets = new Set();
  let reply = "stream: OK\0", scans = 0;
  const server = createServer((socket) => {
    sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.on("error", () => undefined);
    let pending = Buffer.alloc(0), commandRead = false, sizeRead = 0;
    const parts = [];
    socket.on("data", (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      if (!commandRead) {
        if (pending.length < 10) return;
        if (pending.subarray(0, 10).toString() !== "zINSTREAM\0") { socket.destroy(); return; }
        pending = pending.subarray(10); commandRead = true;
      }
      while (pending.length >= 4) {
        const size = pending.readUInt32BE();
        if (size > 64 * 1024 || sizeRead + size > 20 * 1024 ** 2) { socket.destroy(); return; }
        if (pending.length < size + 4) return;
        parts.push(pending.subarray(4, size + 4)); pending = pending.subarray(size + 4); sizeRead += size;
        if (size === 0) {
          scans++;
          const infected = Buffer.concat(parts).includes(Buffer.from("EICAR-STANDARD-ANTIVIRUS-TEST-FILE"));
          socket.end(infected ? "stream: Eicar-Test-Signature FOUND\0" : reply); return;
        }
      }
    });
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  return { port: server.address().port, scans: () => scans, setReply: (value) => { reply = value; }, stop: async () => { for (const socket of sockets) socket.destroy(); await new Promise((resolve) => server.close(resolve)); } };
}

test("production API and worker accept literal brace paths without crossing the build-only CJS chain (local service doubles)", { timeout: 90000 }, async (t) => {
  // Never infer authorization to use an arbitrary DATABASE_URL or a live Nextcloud deployment.
  assert.equal(process.env.FILEHUB_BOUNDARY_TEST_LOCAL, "true", "Run only in the owned local-stack slot with FILEHUB_BOUNDARY_TEST_LOCAL=true");
  const database = new URL(process.env.DATABASE_URL), cloud = new URL(process.env.NEXTCLOUD_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(database.hostname) && database.username === "filehub" && database.pathname === "/filehub", "Requires the dedicated local test database");
  assert.ok(["127.0.0.1", "localhost"].includes(cloud.hostname) && cloud.protocol === "http:", "Requires the local Nextcloud test double");
  assert.ok(process.env.SYSTEM_ADMIN_TEST_USERNAME && process.env.SYSTEM_ADMIN_TEST_PASSWORD);
  const port = await unusedPort(), scanner = await clamdProtocolFixture();
  const env = { ...process.env, NODE_ENV: "production", HOST: "127.0.0.1", PORT: String(port), ERP_AUTH_ENABLED: "false", DMS_MALWARE_SCANNER_MODE: "clamav", DMS_CLAMAV_HOST: "127.0.0.1", DMS_CLAMAV_PORT: String(scanner.port), DMS_CLAMAV_TIMEOUT_MS: "2000", DMS_PROCESSING_TIMEOUT_MS: "30000", DMS_SERVER_PROCESSING_ENABLED: "true", DMS_GMAIL_INTAKE_ENABLED: "false", DMS_AI_CLASSIFICATION_ENABLED: "false", DMS_CONTRACT_REVIEW_ENABLED: "false" };
  const api = guardedProcess("server/index.ts", env), base = `http://127.0.0.1:${port}`;
  let worker, admin, client, userId, spaceId;
  const request = async (method, route, payload, auth) => {
    const headers = { ...(auth ?? {}), ...(payload === undefined ? {} : { "content-type": "application/json" }) };
    return fetch(`${base}${route}`, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload), signal: AbortSignal.timeout(5000) });
  };
  const checkedJson = async (response, status) => { const body = await response.text(); assert.equal(response.status, status, body); return JSON.parse(body); };
  const login = async (username, password) => {
    const response = await request("POST", "/api/auth/login", { username, password });
    const cookie = response.headers.get("set-cookie")?.split(";")[0], data = await checkedJson(response, 200);
    assert.ok(cookie?.includes("fh_session="));
    assert.ok(response.headers.get("set-cookie")?.includes("Secure"));
    return { cookie, "x-csrf-token": data.csrfToken, origin: base };
  };
  t.after(async () => {
    if (worker) await stopOwnedProcess(worker.child, { group: true, graceMs: 5000 });
    if (api.child.exitCode === null) {
      if (spaceId && client) await request("POST", `/api/spaces/${spaceId}/close`, {}, client).catch(() => undefined);
      if (userId && admin) await request("PATCH", `/api/admin/users/${userId}`, { status: "DISABLED" }, admin).catch(() => undefined);
    }
    await stopOwnedProcess(api.child, { group: true, graceMs: 5000 });
    await scanner.stop();
  });
  await poll(async () => {
    assert.equal(api.child.exitCode, null, api.output());
    try { return (await request("GET", "/readyz")).ok; } catch { return false; }
  }, "Actual production API startup");
  assert.equal((await request("GET", "/api/auth/dev-login-hint")).status, 404);
  admin = await login(process.env.SYSTEM_ADMIN_TEST_USERNAME, process.env.SYSTEM_ADMIN_TEST_PASSWORD);
  const suffix = randomUUID().slice(0, 8), username = `boundary.${suffix}`;
  const created = await checkedJson(await request("POST", "/api/admin/users", { username, displayName: "Runtime boundary fixture", password: "BoundaryInitial!2026", role: "USER" }, admin), 201);
  userId = created.id;
  client = await login(username, "BoundaryInitial!2026");
  await checkedJson(await request("POST", "/api/auth/password", { currentPassword: "BoundaryInitial!2026", newPassword: "BoundaryChanged!2026" }, client), 200);
  client = await login(username, "BoundaryChanged!2026");
  const space = await checkedJson(await request("POST", "/api/spaces", { name: `Runtime {one,two} ${suffix}`, quotaBytes: String(1024 ** 3), visibility: "PRIVATE" }, client), 201);
  spaceId = space.id;
  const directory = "literal-{one,two}", filename = "finance-{draft,final}-(x).txt";
  await checkedJson(await request("POST", `/api/spaces/${spaceId}/folders`, { path: directory }, client), 201);
  const coreBytes = Buffer.from(`Core literal filename ${suffix}`);
  const upload = await checkedJson(await request("POST", "/api/uploads", { spaceId, directory, filename, fileSize: String(coreBytes.length), lastModified: "0", fingerprint: createHash("sha256").update(coreBytes).digest("hex") }, client), 201);
  const chunk = await fetch(`${base}/api/uploads/${upload.id}/chunks/1`, { method: "PUT", headers: { ...client, "content-type": "application/octet-stream", "content-length": String(coreBytes.length) }, body: coreBytes, signal: AbortSignal.timeout(5000) });
  await checkedJson(chunk, 200);
  assert.equal((await request("POST", `/api/uploads/${upload.id}/complete`, {}, client)).status, 204);
  const literalPath = `${directory}/${filename}`;
  const download = await request("GET", `/api/spaces/${spaceId}/files/download?path=${encodeURIComponent(literalPath)}`, undefined, client);
  assert.equal(download.status, 200); assert.deepEqual(Buffer.from(await download.arrayBuffer()), coreBytes);
  const files = await checkedJson(await request("GET", `/api/spaces/${spaceId}/files?path=${encodeURIComponent(directory)}`, undefined, client), 200);
  assert.equal(files.length, 1); assert.equal(files[0].name, filename);
  const uploadDocument = (text) => {
    const body = new FormData(); body.set("spaceId", spaceId); body.set("metadata", JSON.stringify({ title: `BoundaryWorker ${suffix}`, type: "Diğer" }));
    body.set("file", new Blob([text], { type: "text/plain" }), filename);
    return fetch(`${base}/api/dms/documents`, { method: "POST", headers: client, body, signal: AbortSignal.timeout(5000) });
  };
  assert.equal((await uploadDocument("EICAR-STANDARD-ANTIVIRUS-TEST-FILE")).status, 422, "Local clamd protocol fixture returns infected, not CLEAN");
  scanner.setReply("stream: ERROR\0");
  assert.equal((await uploadDocument("Fixture scanner uncertainty")).status, 503, "Production adapter remains fail-closed");
  scanner.setReply("stream: OK\0");
  const content = `BoundaryWorker-${suffix} İstanbul literal {one,two} text`;
  const document = await checkedJson(await uploadDocument(content), 201);
  worker = guardedProcess("server/scripts/document-worker.ts", env);
  await poll(() => { assert.equal(worker.child.exitCode, null, worker.output()); return worker.output().includes("Document worker ready"); }, "Actual production worker startup");
  await poll(async () => {
    assert.equal(worker.child.exitCode, null, worker.output());
    const detail = await checkedJson(await request("GET", `/api/dms/documents/${document.id}`, undefined, client), 200);
    return detail.currentVersion?.processing === "READY";
  }, "Production worker extraction", 30000);
  const pages = await checkedJson(await request("GET", `/api/dms/documents/${document.id}/pages`, undefined, client), 200);
  assert.ok(JSON.stringify(pages).includes(content));
  const dmsFile = await request("GET", `/api/dms/documents/${document.id}/file`, undefined, client);
  assert.equal(dmsFile.status, 200); assert.equal(await dmsFile.text(), content);
  const archive = await checkedJson(await request("POST", `/api/spaces/${spaceId}/archives`, {}, client), 202);
  await poll(async () => {
    const jobs = await checkedJson(await request("GET", "/api/archives", undefined, client), 200);
    const job = jobs.find((entry) => entry.id === archive.id);
    assert.notEqual(job?.status, "FAILED", JSON.stringify(job)); return job?.status === "READY";
  }, "Production archive generation", 30000);
  const archiveFile = await request("GET", `/api/archives/${archive.id}/download`, undefined, client);
  assert.equal(archiveFile.status, 200);
  const zip = unzipSync(new Uint8Array(await archiveFile.arrayBuffer()));
  const coreEntries = Object.entries(zip).filter(([name]) => name.endsWith(literalPath));
  assert.equal(coreEntries.length, 1); assert.deepEqual(Buffer.from(coreEntries[0][1]), coreBytes);
  assert.ok(scanner.scans() >= 4, "Upload and worker use the local INSTREAM protocol fixture");
  assert.doesNotMatch(api.output() + worker.output(), /crossed build-only dependency boundary/);
});

const parserCases = [
  { name: "TEXT", mime: "text/plain", bytes: () => Promise.resolve(Buffer.from("İSTANBUL literal {one,two}\fİkinci sayfa")), assertResult: (result) => { assert.equal(result.pages.length, 2); assert.equal(result.pages[0].text, "İSTANBUL literal {one,two}"); } },
  { name: "DOCX", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes: () => readFile(path.join(root, "tests/fixtures/pilot.docx")), assertResult: (result) => assert.ok(result.pages[0].text.length > 10) },
  { name: "PDF", mime: "application/pdf", bytes: () => readFile(path.join(root, "tests/fixtures/pilot-digital.pdf")), assertResult: (result) => { assert.equal(result.pages.length, 3); assert.match(result.pages.map((page) => page.text).join("\n"), /TEST-500/); } },
  { name: "OCR image", mime: "image/png", bytes: () => readFile(path.join(root, "tests/fixtures/sertifika.png")), assertResult: (result) => { assert.match(result.pages[0].text.toLocaleLowerCase("tr-TR"), /sertifika|sertifikası/); assert.ok(result.pages[0].confidence !== null); } },
];
for (const item of parserCases) test(`actual isolated processing entry handles ${item.name} under the test-only CJS boundary`, { timeout: 60000 }, async (t) => {
  // Explicit preload here is essential: the production worker correctly does not forward it.
  const child = fork(path.join(root, "server/dms/processing-child.ts"), [], {
    cwd: root, execArgv: ["--require", preload, "--import", "tsx", "--max-old-space-size=512"],
    env: { PATH: process.env.PATH, NODE_ENV: "production" }, serialization: "advanced",
    detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output = (output + chunk.toString()).slice(-8000); });
  t.after(() => stopOwnedProcess(child, { group: true, graceMs: 2000 }));
  const completed = new Promise((resolve, reject) => {
    let result;
    child.once("error", reject);
    child.on("message", (message) => { if (message.error) reject(new Error(`${message.error}: ${output}`)); else result = message.result; });
    child.once("exit", (code) => { if (code === 0 && result) resolve(result); else reject(new Error(`Processing child exited ${code}: ${output}`)); });
  });
  const bytes = await item.bytes(); assert.ok(bytes.length < 5 * 1024 ** 2, "Use bounded repository fixtures only");
  child.send({ bytes, mime: item.mime, languagePath: path.join(root, "public/processors/lang") });
  const result = await completed;
  item.assertResult(result);
  assert.doesNotMatch(output, /crossed build-only dependency boundary/);
});
