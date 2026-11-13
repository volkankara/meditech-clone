import assert from "node:assert/strict";
import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import test from "node:test";
import { prisma } from "../../server/lib/prisma.js";
import { finishDocumentJob, type ClaimedDocumentJob } from "../../server/services/document-worker.js";
import { stopOwnedProcess } from "../../scripts/local-processes.mjs";

async function poll(check: () => Promise<boolean>, message: string, timeout = 20_000) {
  const deadline = Date.now() + timeout;
  do { if (await check()) return; await new Promise((resolve) => setTimeout(resolve, 50)); } while (Date.now() < deadline);
  assert.fail(message);
}
test("API restart and real worker SIGKILL recover the same upload without losing session, bytes, version or audit", { timeout: 90_000, skip: process.platform === "win32" ? "Requires POSIX SIGTERM/SIGKILL delivery semantics" : false }, async (t) => {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const base = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: "test", PORT: String(port), DMS_SERVER_PROCESSING_ENABLED: "true", DMS_MALWARE_SCANNER_MODE: "development", ARCHIVE_ENABLED: "false" };
  type Instance = { child: ChildProcess; output: string; exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }> };
  const children: Instance[] = [];
  function start(relative: string, changes: Record<string, string> = {}): Instance {
    const child = fork(new URL(relative, import.meta.url), [], { env: { ...env, ...changes }, execArgv: ["--import", "tsx"], detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe", "ipc"] });
    const result = { child, output: "", exited: new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => child.once("exit", (code, signal) => resolve({ code, signal }))) };
    child.stdout!.on("data", (chunk) => { result.output = (result.output + String(chunk)).slice(-6000); });
    child.stderr!.on("data", (chunk) => { result.output = (result.output + String(chunk)).slice(-6000); });
    children.push(result);
    return result;
  }
  t.after(async () => {
    for (const { child } of children) await stopOwnedProcess(child, { group: process.platform !== "win32" });
    await prisma.$disconnect();
  });
  async function readyApi() {
    const instance = start("../../server/index.ts");
    await poll(async () => {
      assert.equal(instance.child.exitCode, null, instance.output);
      try { return (await fetch(`${base}/readyz`, { signal: AbortSignal.timeout(500) })).ok; } catch { return false; }
    }, "API did not become ready");
    return instance;
  }
  async function stop(instance: ReturnType<typeof start>, signal: NodeJS.Signals) {
    instance.child.kill(signal);
    await poll(async () => instance.child.exitCode !== null || instance.child.signalCode !== null, "API did not shut down", 30_000);
    assert.deepEqual(await instance.exited, { code: 0, signal: null }, instance.output);
  }
  let api = await readyApi();
  const login = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: process.env.SYSTEM_ADMIN_TEST_USERNAME ?? "admin", password: process.env.SYSTEM_ADMIN_TEST_PASSWORD, remember: false }) });
  assert.equal(login.status, 200, await login.clone().text());
  const auth = await login.json() as { csrfToken: string };
  const headers = { cookie: login.headers.get("set-cookie")!.split(";")[0], "x-csrf-token": auth.csrfToken, origin: base };
  const json = { ...headers, "content-type": "application/json" };
  const spaceResponse = await fetch(`${base}/api/spaces`, { method: "POST", headers: json, body: JSON.stringify({ name: `Restart ${randomUUID()}`, quotaBytes: String(1024 ** 3), visibility: "PRIVATE" }) });
  assert.equal(spaceResponse.status, 201, await spaceResponse.clone().text());
  const space = await spaceResponse.json() as { id: string };
  const suffix = randomUUID(); const uploadId = randomUUID(); const text = `ProcessRecovery-${suffix} İstanbul belge içeriği`;
  const upload = () => {
    const body = new FormData();
    body.set("spaceId", space.id); body.set("uploadId", uploadId);
    body.set("metadata", JSON.stringify({ title: `Restart ${suffix}`, type: "Diğer" }));
    body.set("file", new Blob([text], { type: "text/plain" }), "restart.txt");
    return fetch(`${base}/api/dms/documents`, { method: "POST", headers, body });
  };
  const uploaded = await upload();
  assert.equal(uploaded.status, 201, await uploaded.clone().text());
  const document = await uploaded.json() as { id: string; currentVersion: { id: string } };
  const before = await prisma.document.findUniqueOrThrow({ where: { id: document.id }, include: { currentVersion: { include: { job: true } } } });
  assert.equal(before.currentVersion!.job!.status, "QUEUED");
  await prisma.documentJob.update({ where: { id: before.currentVersion!.job!.id }, data: { createdAt: new Date(0) } });
  await stop(api, "SIGTERM");
  assert.equal((await prisma.documentJob.findUniqueOrThrow({ where: { id: before.currentVersion!.job!.id } })).status, "QUEUED", "API restart must not discard pending jobs");

  // A separate real worker blocks in its storage GET after persisting the lease, then crashes.
  const sockets = new Set<Socket>();
  const stalledStorage = createServer(() => { /* Intentionally no response until the worker is killed. */ });
  stalledStorage.on("connection", (socket) => { sockets.add(socket); socket.on("close", () => sockets.delete(socket)); });
  await new Promise<void>((resolve) => stalledStorage.listen(0, "127.0.0.1", resolve));
  t.after(async () => { for (const socket of sockets) socket.destroy(); await new Promise<void>((resolve) => stalledStorage.close(() => resolve())); });
  const crashed = start("../../server/scripts/document-worker.ts", { NEXTCLOUD_URL: `http://127.0.0.1:${(stalledStorage.address() as AddressInfo).port}` });
  await poll(async () => (await prisma.documentJob.findUniqueOrThrow({ where: { id: before.currentVersion!.job!.id } })).status === "PROCESSING", "Real worker did not claim the uploaded job");
  const claimed = await prisma.documentJob.findUniqueOrThrow({ where: { id: before.currentVersion!.job!.id } });
  assert.ok(claimed.leaseToken); assert.equal(claimed.attempts, 1);
  crashed.child.kill("SIGKILL");
  assert.deepEqual(await crashed.exited, { code: null, signal: "SIGKILL" });
  // Accelerate the existing 60-second lease, not the production lease configuration.
  await prisma.documentJob.update({ where: { id: claimed.id }, data: { leaseUntil: new Date(0) } });
  const worker = start("../../server/scripts/document-worker.ts");
  await poll(async () => (await prisma.documentJob.findUniqueOrThrow({ where: { id: claimed.id } })).status === "READY", "Restarted worker did not complete recovery");
  const version = await prisma.documentVersion.findUniqueOrThrow({ where: { id: before.currentVersionId! }, include: { job: true, pages: true } });
  assert.equal(version.job!.attempts, 2);
  assert.equal(version.processing, "READY"); assert.equal(version.malwareScan, "CLEAN");
  assert.equal(version.pages.length, 1); assert.equal(version.pages[0].text, text);
  const stale = { id: claimed.id, versionId: claimed.versionId, attempts: claimed.attempts, leaseToken: claimed.leaseToken! } as ClaimedDocumentJob;
  assert.equal(await finishDocumentJob(stale, [{ number: 1, text: "STALE", confidence: null }], "stale"), false);
  await stop(worker, "SIGTERM");

  api = await readyApi();
  const result = await fetch(`${base}/api/dms/documents?space=${space.id}&q=${encodeURIComponent(`ProcessRecovery-${suffix}`)}`, { headers });
  assert.equal(result.status, 200, "Existing HttpOnly session survives a full API process replacement");
  const found = await result.json() as { total: number; documents: Array<{ id: string }> };
  assert.equal(found.total, 1); assert.equal(found.documents[0].id, document.id);
  const downloaded = await fetch(`${base}/api/dms/documents/${document.id}/file`, { headers });
  assert.equal(downloaded.status, 200); assert.equal(await downloaded.text(), text, "Original storage bytes survive API and worker restarts");
  const replay = await upload();
  assert.equal(replay.status, 200, await replay.clone().text());
  assert.equal((await replay.json() as { replayed: boolean }).replayed, true);
  assert.equal(await prisma.documentVersion.count({ where: { documentId: document.id } }), 1);
  assert.equal(await prisma.documentJob.count({ where: { versionId: version.id } }), 1);
  assert.equal(await prisma.activityLog.count({ where: { objectId: document.id, action: "DOCUMENT_CREATED" } }), 1);
  const after = await prisma.document.findUniqueOrThrow({ where: { id: document.id } });
  assert.equal(after.currentVersionId, before.currentVersionId); assert.equal(after.revision, before.revision);
  const requestId = randomUUID();
  const denied = await fetch(`${base}/api/dms/documents`, { method: "POST", headers: { ...headers, "x-csrf-token": "bad", "x-request-id": requestId } });
  assert.equal(denied.status, 403);
  await stop(api, "SIGINT");
  assert.equal(await prisma.activityLog.count({ where: { requestId, action: "REQUEST_DENIED" } }), 1, "Signal shutdown drains denial audit before disconnecting Prisma");
  api = await readyApi();
  assert.equal((await fetch(`${base}/api/dms/documents/${document.id}`, { headers })).status, 200);
  await stop(api, "SIGHUP");
});
