import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import { documentUploadAdmission, UploadAdmission } from "../../server/dms/upload-admission.js";
import { loadConfig } from "../../server/config.js";
import { AppError } from "../../server/lib/errors.js";

const signal = () => new AbortController().signal;

test("upload admission preserves FIFO, rejects overflow and releases exactly once", async () => {
  const gate = new UploadAdmission(1, 2, 1000);
  const first = await gate.acquire(signal());
  const order: number[] = [];
  const second = gate.acquire(signal()).then((release) => { order.push(2); return release; });
  const third = gate.acquire(signal()).then((release) => { order.push(3); return release; });
  await assert.rejects(gate.acquire(signal()), { statusCode: 429, code: "DMS_UPLOAD_BUSY" });
  first(); first();
  const releaseSecond = await second;
  assert.deepEqual(order, [2]);
  releaseSecond();
  (await third)();
  assert.deepEqual(order, [2, 3]);
});

test("queued timeout and abort remove waiters; shutdown rejects pending/new requests", async () => {
  const gate = new UploadAdmission(1, 1, 15);
  const release = await gate.acquire(signal());
  await assert.rejects(gate.acquire(signal()), { statusCode: 429 });
  const controller = new AbortController();
  const waiting = gate.acquire(controller.signal);
  controller.abort();
  await assert.rejects(waiting, { code: "DMS_UPLOAD_ABORTED" });
  await assert.rejects(gate.acquire(controller.signal), { code: "DMS_UPLOAD_ABORTED" });
  const closing = gate.acquire(signal());
  gate.close();
  await assert.rejects(closing, { statusCode: 503 });
  release();
  await assert.rejects(gate.acquire(signal()), { statusCode: 503 });
});

test("real HTTP admission precedes parsing and recovers abort/error/timeout without releasing in-flight storage", { timeout: 15000 }, async (t) => {
  const app = Fastify();
  await app.register(multipart, { attachFieldsToBody: true, limits: { fileSize: 1024, files: 1 } });
  const config = loadConfig({ NODE_ENV: "test", DATABASE_URL: "postgresql://local", NEXTCLOUD_URL: "http://localhost", NEXTCLOUD_SERVICE_USER: "local", NEXTCLOUD_SERVICE_PASSWORD: "local", PUBLIC_APP_URL: "http://localhost", DMS_MAX_CONCURRENT_UPLOADS: "1", DMS_MAX_PENDING_UPLOADS: "1", DMS_UPLOAD_QUEUE_TIMEOUT_MS: "100", DMS_UPLOAD_RECEIVE_TIMEOUT_MS: "1000" });
  const uploads = documentUploadAdmission(app, config);
  let parsed = 0;
  let completeStorage: (() => void) | undefined;
  let enteredStorage: (() => void) | undefined;
  app.setErrorHandler((error: import("fastify").FastifyError, _request, reply) => reply.code(error.statusCode ?? 500).send({ code: error.code }));
  const options = {
    onRequest: [async (request: import("fastify").FastifyRequest) => { if (request.headers.authorization !== "test") throw new AppError(401, "UNAUTHORIZED", "test"); }, uploads.onRequest],
    onError: uploads.onError, onSend: uploads.onSend,
    preHandler: async () => { parsed++; },
  };
  for (const url of ["/create", "/version", "/generate"]) {
    // Independent route modules must receive one shared process budget.
    const admission = documentUploadAdmission(app, config);
    app.post(url, { ...options, onRequest: [options.onRequest[0], admission.onRequest], onError: admission.onError, onSend: admission.onSend }, admission.run(async (request) => {
    if (request.headers["x-storage"] === "hold") {
      const wait = new Promise<void>((resolve) => { completeStorage = resolve; });
      enteredStorage?.();
      await wait;
    }
    if (request.headers["x-fail"]) throw new AppError(503, "STORAGE_FAILED", "test");
    return { ok: true };
    }));
  }
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const clients = new Set<import("node:http").ClientRequest>();
  t.after(async () => { completeStorage?.(); for (const client of clients) client.destroy(); await app.close(); });
  const body = Buffer.from('--test\r\nContent-Disposition: form-data; name="file"; filename="test.txt"\r\nContent-Type: text/plain\r\n\r\ntext\r\n--test--\r\n');
  const send = (url = "/create", headers: Record<string, string> = {}, finish = true, payload = body) => {
    const client = httpRequest(`${address}${url}`, { method: "POST", headers: { authorization: "test", "content-type": "multipart/form-data; boundary=test", ...headers } });
    clients.add(client);
    const result = new Promise<number>((resolve, reject) => {
      const timeout = setTimeout(() => { client.destroy(); reject(new Error(`HTTP request stalled: ${url} ${JSON.stringify(headers)} finish=${finish}`)); }, 3000);
      const finishResult = (value: number) => { clearTimeout(timeout); resolve(value); };
      client.once("response", (response) => { response.resume(); response.once("end", () => finishResult(response.statusCode!)); response.once("aborted", () => finishResult(0)); });
      client.once("error", () => finishResult(0));
      client.once("close", () => finishResult(0));
    });
    if (finish) client.end(payload); else { client.flushHeaders(); client.write(body.subarray(0, 80)); }
    return { client, result };
  };
  assert.equal(await send("/create", { authorization: "bad" }, false).result, 401, "auth rejection must not wait for a complete body");
  assert.equal(parsed, 0);
  const stalled = send("/create", {}, false);
  await delay(25);
  assert.equal(await send("/version").result, 429, "create and version must share pre-parser capacity");
  assert.equal(parsed, 0, "queued multipart must not reach preHandler");
  const queued = send("/version");
  await delay(25);
  stalled.client.destroy();
  assert.equal(await queued.result, 200, "aborted receiver must return its permit");
  const started = new Promise<void>((resolve) => { enteredStorage = resolve; });
  const held = send("/create", { "x-storage": "hold" });
  await started;
  held.client.destroy();
  assert.equal(await send("/version").result, 429, "disconnect during storage must keep its permit until storage settles");
  assert.equal(await send("/generate").result, 429, "generated files cannot bypass the upload memory budget");
  completeStorage!();
  assert.equal(await send("/generate").result, 200);
  assert.equal(await send("/create", { "x-fail": "yes" }).result, 503);
  assert.equal(await send().result, 200, "failed storage must return its permit");
  assert.equal(await send("/create", {}, true, Buffer.concat([body.subarray(0, body.indexOf("text\r\n")), Buffer.alloc(2048, 65), Buffer.from("\r\n--test--\r\n")])).result, 413);
  assert.equal(await send().result, 200, "parser error must return its permit");
  const timedOut = send("/create", {}, false);
  assert.equal(await timedOut.result, 0, "slow receiver socket must close on the absolute deadline");
  assert.equal(await send().result, 200);
  const shutdownReceiver = send("/create", {}, false);
  await delay(25);
  const shutdownQueue = send("/version");
  await delay(25);
  await app.close();
  assert.equal(await shutdownQueue.result, 503);
  assert.equal(await shutdownReceiver.result, 0);
});
