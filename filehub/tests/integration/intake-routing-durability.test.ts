import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import type { FastifyRequest } from "fastify";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { DocumentStorage } from "../../server/dms/storage.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { DocumentWorker, finishDocumentJob } from "../../server/services/document-worker.js";
import { classifyAndRoute } from "../../server/services/intake.js";
import { recoverStorageOperations } from "../../server/services/storage-recovery.js";
import { startFakeNextcloud } from "../support/fake-nextcloud.js";

const barrier = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};
async function until(check: () => Promise<boolean>, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await check()) return; await delay(20); }
  assert.fail("Fixture did not reach the expected bounded synchronization point");
}

test("intake routing: atomic READY metadata event, stale snapshot fencing, long lease, MOVE compensation and crash replay", { timeout: 90_000 }, async (t) => {
  const existing = await prisma.sharedSpace.aggregate({ _max: { nextcloudFolderId: true } });
  const fake = await startFakeNextcloud({ serviceUser: process.env.NEXTCLOUD_SERVICE_USER, firstGroupFolderId: Math.max(4_000_000, (existing._max.nextcloudFolderId ?? 0) + 1) });
  const config = loadConfig({ ...process.env, NODE_ENV: "test", NEXTCLOUD_URL: fake.url, DMS_MALWARE_SCANNER_MODE: "development", DMS_SERVER_PROCESSING_ENABLED: "true",
    DMS_AI_CLASSIFICATION_ENABLED: "false", DMS_CONTRACT_REVIEW_ENABLED: "false", DMS_GMAIL_INTAKE_ENABLED: "false" });
  const app = await buildApp(config), storage = new DocumentStorage(new NextcloudClient(config));
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const suffix = randomUUID().slice(0, 8);
  const owner = await prisma.user.create({ data: { username: `routing.fixture.${suffix}`, displayName: "Routing fixture", passwordHash: admin.passwordHash, quotaBytes: 1024n ** 3n } });
  const documents: string[] = [], events: string[] = [];
  t.after(async () => {
    await app.close(); await fake.close();
    await prisma.dmsOutbox.updateMany({ where: { id: { in: events }, status: { in: ["QUEUED", "PROCESSING"] } }, data: { status: "FAILED", deadLetterAt: new Date(), leaseToken: null, leaseUntil: null } });
    await prisma.document.updateMany({ where: { id: { in: documents } }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.updateMany({ where: { ownerId: owner.id }, data: { deletedAt: new Date() } });
    await prisma.user.update({ where: { id: owner.id }, data: { status: "DISABLED" } });
  });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: owner.username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD!, remember: false } });
  assert.equal(login.statusCode, 200, login.body);
  const headers = { cookie: String(login.headers["set-cookie"]).split(";")[0], "x-csrf-token": login.json<{ csrfToken: string }>().csrfToken, host: "localhost:3002", origin: "http://localhost:3002" };
  const createSpace = async (name: string) => {
    const result = await app.inject({ method: "POST", url: "/api/spaces", headers, payload: { name: `${name} ${suffix}`, quotaBytes: "1048576", visibility: "PRIVATE" } });
    assert.equal(result.statusCode, 201, result.body);
    return prisma.sharedSpace.findUniqueOrThrow({ where: { id: result.json<{ id: string }>().id } });
  };
  const source = await createSpace("Routing intake"), target = await createSpace("Routing department");
  await prisma.sharedSpace.update({ where: { id: source.id }, data: { kind: "INTAKE" } });
  await prisma.sharedSpace.update({ where: { id: target.id }, data: { department: `Routing ${suffix}` } });
  await prisma.routingRule.create({ data: { intakeSpaceId: source.id, documentType: "Fatura", targetSpaceId: target.id, automatic: true } });
  const text = "Fatura no: 123 KDV vergi numarası 123456 Ödenecek tutar 10 TL";
  const fixture = async () => {
    const id = randomUUID(), boundary = `routing-${id}`;
    const metadata = { title: `Routing ${id}`, type: "Fatura", number: `RT-${id}`, notes: "Original snapshot" };
    const body = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="spaceId"\r\n\r\n${source.id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="uploadId"\r\n\r\n${id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="routing.txt"\r\nContent-Type: text/plain\r\n\r\n${text}\r\n--${boundary}--\r\n`);
    const result = await app.inject({ method: "POST", url: "/api/dms/documents", headers: { ...headers, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: body });
    assert.equal(result.statusCode, 201, result.body);
    const created = result.json<{ id: string; versionId: string }>(); documents.push(created.id);
    const token = randomUUID();
    const job = await prisma.documentJob.update({ where: { versionId: created.versionId }, data: { status: "PROCESSING", attempts: 1, leaseToken: token, leaseUntil: new Date(Date.now() + 60_000) } });
    assert.equal(await finishDocumentJob({ id: job.id, versionId: created.versionId, attempts: 1, leaseToken: token }, [{ number: 1, text, confidence: 100 }], "routing-fixture"), true);
    const event = await prisma.dmsOutbox.findUniqueOrThrow({ where: { uniqueKey: `intake-process:${created.versionId}` } }); events.push(event.id);
    return { ...created, event, metadata };
  };
  const worker = new DocumentWorker(config, storage);

  await t.test("READY metadata event is atomic and old event cannot consume the replacement", async () => {
    const item = await fixture();
    const trigger = `routing_atomic_${suffix}`;
    await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'DOCUMENT_METADATA_UPDATED' AND NEW."objectId" = '${item.id}' THEN RAISE EXCEPTION 'fixture metadata audit failure'; END IF; RETURN NEW; END $$`);
    await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
    const edit = () => app.inject({ method: "POST", url: `/api/dms/documents/${item.id}/metadata`, headers, payload: { revision: 1, metadata: { ...item.metadata, notes: "READY metadata copy" } } });
    try { assert.equal((await edit()).statusCode, 500); }
    finally { await prisma.$executeRawUnsafe(`DROP TRIGGER "${trigger}" ON "ActivityLog"`); await prisma.$executeRawUnsafe(`DROP FUNCTION "${trigger}"()`); }
    assert.equal(await prisma.documentVersion.count({ where: { documentId: item.id } }), 1);
    assert.equal(await prisma.dmsOutbox.count({ where: { payload: { path: ["documentId"], equals: item.id }, eventName: "INTAKE_PROCESSING_COMPLETED" } }), 1);
    const updated = await edit(); assert.equal(updated.statusCode, 201, updated.body);
    const versionId = updated.json<{ versionId: string }>().versionId;
    const next = await prisma.dmsOutbox.findUniqueOrThrow({ where: { uniqueKey: `intake-process:${versionId}` } }); events.push(next.id);
    const aliases = await prisma.documentVersion.findMany({ where: { documentId: item.id } });
    assert.equal(aliases[0].storagePath, aliases[1].storagePath); assert.equal(aliases[0].sha256, aliases[1].sha256);
    assert.equal(await worker.runRoutingOutboxOnce(item.event.id), true);
    assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } })).status, "READY");
    assert.equal((await prisma.document.findUniqueOrThrow({ where: { id: item.id } })).spaceId, source.id);
    assert.equal(await worker.runRoutingOutboxOnce(next.id), true);
    const routed = await prisma.document.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(routed.spaceId, target.id); assert.equal(await prisma.documentVersion.count({ where: { documentId: item.id } }), 3);
    assert.equal(await prisma.dmsOutbox.count({ where: { uniqueKey: `intake-process:${routed.currentVersionId}` } }), 0, "Final SHARED routing version must not spawn another intake event");
    const counters = await prisma.sharedSpace.findMany({ where: { id: { in: [source.id, target.id] } } });
    assert.equal(counters.find((space) => space.id === source.id)!.usedBytes, 0n);
    assert.equal(counters.find((space) => space.id === target.id)!.usedBytes, BigInt(Buffer.byteLength(text)));
    assert.equal(await worker.runRoutingOutboxOnce(next.id), false);
  });

  for (const mode of ["manual", "worker"] as const) await t.test(`${mode} stale classification cannot overwrite intake suggestions`, async () => {
    const item = await fixture(), locked = barrier(), release = barrier();
    const before = await prisma.intakeRecord.findUniqueOrThrow({ where: { documentId: item.id } });
    const holding = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Document" WHERE "id" = ${item.id}::uuid FOR UPDATE`;
      locked.resolve(); await release.promise;
      await tx.document.update({ where: { id: item.id }, data: { title: "Corrected concurrent snapshot", revision: { increment: 1 } } });
    }, { timeout: 10_000 });
    await locked.promise;
    const running = mode === "manual" ? app.inject({ method: "POST", url: `/api/dms/intake/${source.id}/route`, headers, payload: { documentId: item.id } }).then((response) => {
      assert.equal(response.statusCode, 409, response.body); assert.equal(response.json<{ error: { code: string } }>().error.code, "DOCUMENT_CHANGED");
    }) : worker.runRoutingOutboxOnce(item.event.id).then((ran) => assert.equal(ran, true));
    try {
      await until(async () => {
        const rows = await prisma.$queryRaw<Array<{ blocked: bigint }>>`SELECT count(*) AS blocked FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%FROM "Document"%FOR UPDATE%'`;
        return rows[0].blocked > 0n;
      });
    } finally { release.resolve(); }
    await holding; await running;
    assert.deepEqual(await prisma.intakeRecord.findUniqueOrThrow({ where: { documentId: item.id } }), before);
    assert.equal(await prisma.storageOperation.count({ where: { documentId: item.id, kind: "MOVE" } }), 0);
    if (mode === "worker") assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } })).status, "READY", "Stale snapshot is terminal safe-noop, not retry consumption");
    else await prisma.dmsOutbox.update({ where: { id: item.event.id }, data: { status: "READY", completedAt: new Date() } });
  });

  await t.test("strict expected version and event selector never touch another event", async () => {
    const item = await fixture(), token = randomUUID();
    assert.equal(await worker.runRoutingOutboxOnce(randomUUID()), false);
    assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } })).attempts, 0);
    await assert.rejects(worker.runRoutingOutboxOnce("not-a-uuid"));
    await prisma.dmsOutbox.update({ where: { id: item.event.id }, data: { status: "PROCESSING", leaseToken: token, leaseUntil: new Date(Date.now() + 60_000) } });
    const request = { id: item.id, ip: "127.0.0.1", auth: { userId: owner.id }, log: { warn: () => undefined, error: () => undefined } } as unknown as FastifyRequest;
    const before = await prisma.intakeRecord.findUniqueOrThrow({ where: { documentId: item.id } });
    await assert.rejects(classifyAndRoute(storage, config, request, owner.id, item.id, undefined, { outboxId: item.event.id, leaseToken: token, expectedVersionId: randomUUID() }), (error: unknown) => (error as { code: string }).code === "INTAKE_ROUTING_STALE");
    assert.deepEqual(await prisma.intakeRecord.findUniqueOrThrow({ where: { documentId: item.id } }), before);
    await prisma.dmsOutbox.update({ where: { id: item.event.id }, data: { status: "READY", completedAt: new Date(), leaseToken: null, leaseUntil: null } });
  });

  await t.test("long real MOVE renews lease and a second worker cannot claim it", async () => {
    const item = await fixture(), entered = barrier(), release = barrier();
    const delayed = new DocumentStorage(new NextcloudClient(config));
    const move = delayed.moveDocumentFolder.bind(delayed);
    delayed.moveDocumentFolder = async (...args) => { entered.resolve(); await release.promise; await move(...args); };
    const running = new DocumentWorker(config, delayed).runRoutingOutboxOnce(item.event.id);
    await entered.promise;
    const before = await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } });
    try {
      await until(async () => (await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } })).leaseUntil!.getTime() > before.leaseUntil!.getTime() + 15_000, 27_000);
      assert.equal(await worker.runRoutingOutboxOnce(item.event.id), false);
      const during = await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } });
      assert.equal(during.attempts, 1); assert.equal(during.leaseToken, before.leaseToken);
    } finally { release.resolve(); }
    await running;
    assert.equal((await prisma.document.findUniqueOrThrow({ where: { id: item.id } })).spaceId, target.id);
    assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } })).status, "READY");
  });

  await t.test("token loss during MOVE rolls back domain and journal recovery restores bytes", async () => {
    const item = await fixture(), entered = barrier(), release = barrier();
    const delayed = new DocumentStorage(new NextcloudClient(config)), move = delayed.moveDocumentFolder.bind(delayed);
    delayed.moveDocumentFolder = async (...args) => { await move(...args); entered.resolve(); await release.promise; };
    const counters = await prisma.sharedSpace.findMany({ where: { id: { in: [source.id, target.id] } }, orderBy: { id: "asc" } });
    const running = new DocumentWorker(config, delayed).runRoutingOutboxOnce(item.event.id);
    await entered.promise;
    const replacement = randomUUID();
    await prisma.dmsOutbox.update({ where: { id: item.event.id }, data: { leaseToken: replacement } });
    release.resolve(); await running;
    assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } })).leaseToken, replacement);
    assert.equal((await prisma.document.findUniqueOrThrow({ where: { id: item.id } })).spaceId, source.id);
    assert.equal(await prisma.documentVersion.count({ where: { documentId: item.id } }), 1);
    assert.deepEqual((await prisma.sharedSpace.findMany({ where: { id: { in: [source.id, target.id] } }, orderBy: { id: "asc" } })).map((space) => space.usedBytes), counters.map((space) => space.usedBytes));
    const operation = await prisma.storageOperation.findFirstOrThrow({ where: { documentId: item.id, kind: "MOVE" } });
    assert.equal(operation.status, "RECOVERING");
    await prisma.storageOperation.update({ where: { id: operation.id }, data: { leaseExpiresAt: new Date(0), nextAttemptAt: new Date(0) } });
    assert.equal((await recoverStorageOperations(storage, { operationId: operation.id })).recovered, 1);
    assert.equal(await storage.folderExists(source.nextcloudMountPoint!, item.id), true); assert.equal(await storage.folderExists(target.nextcloudMountPoint!, item.id), false);
    const version = await prisma.documentVersion.findUniqueOrThrow({ where: { id: item.versionId } });
    assert.equal(fake.readGroupFile(source.nextcloudMountPoint!, version.storagePath)?.toString(), text);
    await prisma.dmsOutbox.update({ where: { id: item.event.id }, data: { status: "READY", completedAt: new Date(), leaseToken: null, leaseUntil: null } });
  });

  await t.test("real child crash after domain commit replays without duplicate versions or quota", async () => {
    const item = await fixture();
    const child = fork(new URL("../support/routing-commit-crash-worker.ts", import.meta.url), [item.event.id], { execArgv: ["--import", "tsx"], env: { ...process.env, NODE_ENV: "test", NEXTCLOUD_URL: fake.url,
      DMS_MALWARE_SCANNER_MODE: "development", DMS_SERVER_PROCESSING_ENABLED: "true", DMS_AI_CLASSIFICATION_ENABLED: "false", DMS_GMAIL_INTAKE_ENABLED: "false", DMS_CONTRACT_REVIEW_ENABLED: "false", FILEHUB_ROUTING_TEST_LOCAL: "true" }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
    let diagnostic = ""; child.stderr?.on("data", (chunk: Buffer) => { diagnostic = (diagnostic + chunk.toString()).slice(-4000); });
    t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`Routing crash fixture timeout: ${diagnostic}`)); }, 10_000);
      child.once("error", (error) => { clearTimeout(timer); reject(error); });
      child.once("exit", () => { clearTimeout(timer); reject(new Error(`Routing crash fixture exited before barrier: ${diagnostic}`)); });
      child.once("message", (message: { beforeAcknowledgement: string }) => { clearTimeout(timer); assert.equal(message.beforeAcknowledgement, item.event.id); resolve(); });
    });
    const committed = await prisma.document.findUniqueOrThrow({ where: { id: item.id } }); assert.equal(committed.spaceId, target.id);
    const count = await prisma.documentVersion.count({ where: { documentId: item.id } });
    const counters = (await prisma.sharedSpace.findMany({ where: { id: { in: [source.id, target.id] } }, orderBy: { id: "asc" } })).map((space) => space.usedBytes);
    assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } })).status, "PROCESSING");
    const exited = once(child, "exit"); child.kill("SIGKILL"); await exited;
    await prisma.dmsOutbox.update({ where: { id: item.event.id }, data: { leaseUntil: new Date(0) } });
    assert.equal(await worker.runRoutingOutboxOnce(item.event.id), true);
    assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: item.event.id } })).status, "READY");
    assert.deepEqual(await prisma.document.findUniqueOrThrow({ where: { id: item.id } }), committed);
    assert.equal(await prisma.documentVersion.count({ where: { documentId: item.id } }), count);
    assert.deepEqual((await prisma.sharedSpace.findMany({ where: { id: { in: [source.id, target.id] } }, orderBy: { id: "asc" } })).map((space) => space.usedBytes), counters);
    assert.equal(await prisma.storageOperation.count({ where: { documentId: item.id, kind: "MOVE", status: "COMMITTED" } }), 1);
  });
});
