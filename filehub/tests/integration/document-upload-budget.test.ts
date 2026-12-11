import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { prisma } from "../../server/lib/prisma.js";
import { startFakeNextcloud } from "../support/fake-nextcloud.js";

test("real isolated DMS API: 20 MiB concurrent uploads, bounded RSS, storage errors and exact version bytes", { timeout: 90000 }, async (t) => {
  const existing = await prisma.sharedSpace.aggregate({ _max: { nextcloudFolderId: true } });
  // Keep this independent fake outside the shared test stack's sequential folder-ID namespace.
  const fake = await startFakeNextcloud({ serviceUser: process.env.NEXTCLOUD_SERVICE_USER, firstGroupFolderId: Math.max(1_000_000, (existing._max.nextcloudFolderId ?? 0) + 1) });
  let puts = 0; let activePuts = 0; let maxActivePuts = 0; let failNextPut = false;
  const proxy = createServer((request, response) => {
    void (async () => {
      const isPut = request.method === "PUT" && request.url!.includes(".belge-merkezi");
      if (isPut) {
        puts++; activePuts++; maxActivePuts = Math.max(maxActivePuts, activePuts);
        if (failNextPut) { failNextPut = false; request.resume(); activePuts--; response.writeHead(503); response.end(); return; }
        await delay(150); // Real slow WebDAV keeps both API permits occupied.
      }
      const upstream = httpRequest(new URL(request.url!, fake.url), { method: request.method, headers: { ...request.headers, host: new URL(fake.url).host } }, (result) => {
        response.writeHead(result.statusCode!, result.headers);
        result.pipe(response);
        result.once("end", () => { if (isPut) activePuts--; });
      });
      upstream.once("error", () => { if (isPut) activePuts--; response.destroy(); });
      request.pipe(upstream);
    })().catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  t.after(async () => { proxy.closeAllConnections(); await new Promise<void>((resolve) => proxy.close(() => resolve())); await fake.close(); await prisma.$disconnect(); });
  const child = fork(new URL("../fixtures/document-upload-api-child.ts", import.meta.url), [], {
    execArgv: ["--max-old-space-size=192", "--import", "tsx"],
    // This scenario measures capacity and memory for 20 large requests. Short
    // admission deadlines are tested separately; keep this fixture bounded while
    // allowing a shared host to drain ten batches of two scanned files.
    env: { ...process.env, NODE_ENV: "test", NEXTCLOUD_URL: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, DMS_MAX_DOCUMENT_BYTES: String(20 * 1024 ** 2), DMS_MAX_CONCURRENT_UPLOADS: "2", DMS_MAX_PENDING_UPLOADS: "32", DMS_UPLOAD_QUEUE_TIMEOUT_MS: "30000" },
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let errors = ""; child.stderr!.on("data", (chunk) => { errors = (errors + String(chunk)).slice(-2000); });
  const exited = once(child, "exit");
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM"); });
  const ready = await Promise.race([once(child, "message").then(([message]) => message as { address: string }), exited.then(() => { throw new Error(`Upload API exited before readiness: ${errors}`); })]);
  const base = ready.address;
  let commandId = 0;
  type MemoryProof = { baseline: NodeJS.MemoryUsage; peak: NodeJS.MemoryUsage; error?: string };
  const command = (name: string) => new Promise<MemoryProof>((resolve, reject) => {
    const id = ++commandId;
    const timer = setTimeout(() => { child.removeListener("message", receive); reject(new Error(`Upload API command timeout: ${name}`)); }, 10000);
    const receive = (value: unknown) => {
      const message = value as MemoryProof & { id: number };
      if (message.id !== id) return;
      child.removeListener("message", receive); clearTimeout(timer);
      if (message.error) reject(new Error(message.error)); else resolve(message);
    };
    child.on("message", receive); child.send({ id, command: name });
  });
  const login = async (username: string, password: string) => {
    const result = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password, remember: false }) });
    assert.equal(result.status, 200, await result.clone().text());
    const session = await result.json() as { csrfToken: string };
    return { cookie: result.headers.get("set-cookie")!.split(";")[0], "x-csrf-token": session.csrfToken, origin: base };
  };
  const admin = await login(process.env.SYSTEM_ADMIN_TEST_USERNAME ?? "admin", process.env.SYSTEM_ADMIN_TEST_PASSWORD!);
  const suffix = randomUUID(); const password = "UploadBudget!2026Start";
  const userResponse = await fetch(`${base}/api/admin/users`, { method: "POST", headers: { ...admin, "content-type": "application/json" }, body: JSON.stringify({ username: `upload.${suffix}`, displayName: "Upload Budget", email: `${suffix}@buray.test`, password, role: "USER" }) });
  assert.equal(userResponse.status, 201, await userResponse.clone().text());
  const user = await userResponse.json() as { id: string };
  await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: false } });
  const auth = await login(`upload.${suffix}`, password);
  const spaceResponse = await fetch(`${base}/api/spaces`, { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ name: `Upload Budget ${suffix}`, quotaBytes: String(1024 ** 3), visibility: "PRIVATE" }) });
  assert.equal(spaceResponse.status, 201, await spaceResponse.clone().text());
  const space = await spaceResponse.json() as { id: string };
  const payload = Buffer.alloc(20 * 1024 ** 2, 65);
  const upload = async (file: Buffer, document?: { id: string; revision: number }) => {
    const boundary = randomUUID();
    const fields = document ? { revision: String(document.revision) } : { spaceId: space.id, uploadId: randomUUID(), metadata: JSON.stringify({ title: `Budget ${randomUUID()}`, type: "Diğer" }) };
    const prelude = Buffer.from(Object.entries(fields).map(([key, value]) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`).join("") + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="budget.txt"\r\nContent-Type: text/plain\r\n\r\n`);
    const ending = Buffer.from(`\r\n--${boundary}--\r\n`);
    const client = httpRequest(`${base}/api/dms/documents${document ? `/${document.id}/versions` : ""}`, { method: "POST", headers: { ...auth, "content-type": `multipart/form-data; boundary=${boundary}`, "content-length": String(prelude.length + file.length + ending.length) } });
    const result = new Promise<{ status: number; body: string }>((resolve, reject) => {
      client.once("error", reject);
      client.once("response", (response) => {
        let body = ""; response.setEncoding("utf8"); response.on("data", (chunk: string) => { body += chunk; });
        response.once("end", () => resolve({ status: response.statusCode!, body })); response.once("error", reject);
      });
    });
    const writer = new AbortController();
    const write = async () => {
      for (const data of [prelude, file, ending]) {
        for (let offset = 0; offset < data.length; offset += 64 * 1024) {
          writer.signal.throwIfAborted();
          if (!client.write(data.subarray(offset, offset + 64 * 1024))) await once(client, "drain", { signal: writer.signal });
        }
      }
      client.end();
    };
    // A rejected oversize body can stop the writer early; observe both promises, never leak a writer.
    const sending = write().catch(() => undefined);
    try { return await result; }
    finally {
      // An early 413/503 can close the socket while a writer awaits drain.
      // Cancellation must wake that writer before awaiting its completion.
      writer.abort(); client.destroy(); await sending;
    }
  };
  const warm = await upload(Buffer.from("warm")); assert.equal(warm.status, 201, warm.body);
  await command("measure"); const start = performance.now();
  const batch = await Promise.all(Array.from({ length: 20 }, () => upload(payload)));
  for (const response of batch) assert.equal(response.status, 201, response.body);
  assert.equal(maxActivePuts, 2, "20 real HTTP requests must never exceed the shared storage/upload capacity");
  const large = JSON.parse(batch[0].body) as { id: string };
  const document = await prisma.document.findUniqueOrThrow({ where: { id: large.id } });
  const versionResponse = await upload(payload, document); assert.equal(versionResponse.status, 201, versionResponse.body);
  const version = await prisma.documentVersion.findFirstOrThrow({ where: { documentId: large.id }, orderBy: { sequence: "desc" } });
  const mounted = await prisma.sharedSpace.findUniqueOrThrow({ where: { id: space.id } });
  assert.equal(version.size, BigInt(payload.length));
  assert.equal(version.sha256, createHash("sha256").update(payload).digest("hex"));
  assert.ok(fake.readGroupFile(mounted.nextcloudMountPoint!, version.storagePath)!.equals(payload));
  const beforeFailure = mounted.usedBytes;
  failNextPut = true;
  const failed = await upload(Buffer.from("failed")); assert.equal(failed.status, 502, failed.body);
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: space.id } })).usedBytes, beforeFailure);
  assert.equal((await upload(Buffer.from("recovered"))).status, 201);
  const writesBeforeOversize = puts;
  const oversize = await upload(Buffer.alloc(payload.length + 1, 65)); assert.equal(oversize.status, 413, oversize.body);
  assert.equal(puts, writesBeforeOversize);
  assert.equal((await upload(Buffer.from("after-limit"))).status, 201);
  const proof = await command("snapshot");
  const rssGrowth = proof.peak.rss - proof.baseline.rss; const heapGrowth = proof.peak.heapUsed - proof.baseline.heapUsed;
  t.diagnostic(JSON.stringify({ uploadBudget: { concurrentHttpRequests: 20, maxActivePuts, fileBytes: payload.length, ms: Math.round(performance.now() - start), rssGrowth, heapGrowth, peakRss: proof.peak.rss, peakExternal: proof.peak.external }, rssGrowthBudgetMiB: 256, heapGrowthBudgetMiB: 96 }));
  assert.ok(rssGrowth < 256 * 1024 ** 2 && heapGrowth < 96 * 1024 ** 2, "Real API memory excludes client, fake storage and build, not multipart/hash/scan/DB/fetch work.");
  await command("stop");
  assert.deepEqual(await exited, [0, null], errors);
});
