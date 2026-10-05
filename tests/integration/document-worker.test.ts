import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { loadConfig } from "../../server/config.js";
import type { DocumentStorage } from "../../server/dms/storage.js";
import { prisma } from "../../server/lib/prisma.js";
import { claimDocumentJob, DocumentWorker, failDocumentJob, finishDocumentJob, renewDocumentJob, type ClaimedDocumentJob } from "../../server/services/document-worker.js";
import { listDocuments } from "../../server/services/documents.js";

test("server worker: concurrent claim, crash recovery, token fencing, retry, checksum and offline extraction", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test", DMS_MALWARE_SCANNER_MODE: "development", DMS_SERVER_PROCESSING_ENABLED: "true" });
  const owner = await prisma.user.findFirstOrThrow({ where: { role: "SYSTEM_ADMIN", status: "ACTIVE" } });
  const space = await prisma.sharedSpace.create({ data: { name: `Worker ${randomUUID()}`, ownerId: owner.id, quotaBytes: 1_000_000n, provisioningStatus: "ACTIVE", nextcloudMountPoint: "worker-fixture" } });
  const stored = new Map<string, Buffer>();
  let index = 0;
  const fixture = async (text = "Sunucu işleme İSTANBUL", hash?: string) => {
    const document = await prisma.document.create({ data: { spaceId: space.id, createdById: owner.id, title: "Worker fixture", number: randomUUID(), type: "Diğer" } });
    const bytes = Buffer.from(text);
    const version = await prisma.documentVersion.create({ data: {
      documentId: document.id, sequence: 1, storagePath: document.id, filename: "test.txt", mime: "text/plain", size: BigInt(bytes.length),
      sha256: hash ?? createHash("sha256").update(bytes).digest("hex"), metadata: {}, createdById: owner.id, malwareScan: "QUARANTINED",
    } });
    await prisma.document.update({ where: { id: document.id }, data: { currentVersionId: version.id } });
    const job = await prisma.documentJob.create({ data: { versionId: version.id, createdAt: new Date(1000 + index++) } });
    assert.ok(Math.abs(job.nextAttemptAt.getTime() - Date.now()) < 2_000, "Queue defaults must use UTC on non-UTC PostgreSQL servers");
    stored.set(version.storagePath, bytes);
    return { document, version, job };
  };
  t.after(async () => {
    await prisma.document.updateMany({ where: { spaceId: space.id }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } });
    await prisma.$disconnect();
  });
  const storage = { get: async (_mount: string, storagePath: string) => new Response(new Uint8Array(stored.get(storagePath)!)) } as unknown as DocumentStorage;
  const worker = new DocumentWorker(config, storage);

  const first = await fixture();
  const second = await fixture();
  const crashAfterClaim = async () => {
    const child = fork(new URL("../support/claim-crash-worker.ts", import.meta.url), [], { execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "ignore", "ipc"] });
    t.after(() => { child.kill("SIGKILL"); });
    const job = await new Promise<ClaimedDocumentJob | null>((resolve, reject) => {
      const deadline = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Claim process timed out")); }, 5000);
      child.once("error", (error) => { clearTimeout(deadline); reject(error); });
      child.once("exit", () => { clearTimeout(deadline); reject(new Error("Claim process exited before reporting")); });
      child.once("message", (message: { job: ClaimedDocumentJob | null }) => { clearTimeout(deadline); resolve(message.job); });
    });
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
    return job;
  };
  const [a, b] = await Promise.all([crashAfterClaim(), claimDocumentJob(3)]);
  assert.ok(a && b);
  assert.notEqual(a.id, b.id, "Two processes cannot claim one lease");
  assert.deepEqual(new Set([a.id, b.id]), new Set([first.job.id, second.job.id]));
  const lease = await prisma.documentJob.findUniqueOrThrow({ where: { id: a.id } });
  assert.ok(lease.leaseUntil && lease.leaseUntil.getTime() - Date.now() > 50_000 && lease.leaseUntil.getTime() - Date.now() <= 60_000, "SQL lease must not shift with PostgreSQL timezone");
  assert.equal(await renewDocumentJob(a), true);
  await claimDocumentJob(3);
  assert.equal((await prisma.documentJob.findUniqueOrThrow({ where: { id: a.id } })).leaseToken, a.leaseToken, "A renewed lease is not immediately expired in a non-UTC session");
  await prisma.documentVersion.update({ where: { id: b.versionId }, data: { malwareScan: "CLEAN" } });
  assert.equal(await finishDocumentJob(b, [{ number: 1, text: "completed", confidence: null }], "test"), true);

  // The first process was killed; advance lease expiry instead of waiting 60 seconds in a test.
  await prisma.documentJob.update({ where: { id: a.id }, data: { leaseUntil: new Date(0) } });
  const recovered = await claimDocumentJob(3);
  assert.ok(recovered);
  assert.equal(recovered.id, a.id);
  assert.notEqual(recovered.leaseToken, a.leaseToken);
  assert.equal(recovered.attempts, 2);
  assert.equal(await renewDocumentJob(a), false);
  assert.equal(await finishDocumentJob(a, [{ number: 1, text: "stale", confidence: null }], "stale"), false);
  assert.equal(await failDocumentJob(a, 3, "stale failure", true, "ERROR"), false);
  assert.equal(await failDocumentJob(recovered, 3, "temporary"), true);
  await prisma.documentJob.update({ where: { id: recovered.id }, data: { nextAttemptAt: new Date(0) } });
  assert.equal(await worker.runOnce(), true);
  const processed = await prisma.documentVersion.findUniqueOrThrow({ where: { id: recovered.versionId }, include: { pages: true, job: true } });
  assert.equal(processed.processing, "READY");
  assert.equal(processed.malwareScan, "CLEAN");
  assert.equal(processed.pages[0].text, "Sunucu işleme İSTANBUL");
  assert.equal(processed.pages[0].searchText, "sunucu isleme istanbul");
  assert.equal(processed.job?.leaseToken, null);
  const query = { space: space.id, q: "Sunucu işleme", page: 1 };
  assert.equal((await listDocuments(owner.id, query, { NODE_ENV: "test" })).total, 1);
  assert.equal((await listDocuments(owner.id, query, { NODE_ENV: "production" })).total, 0, "Development scan evidence cannot expose extracted text in production search");
  await prisma.documentVersion.update({ where: { id: processed.id }, data: { malwareScan: "ERROR" } });
  assert.equal((await listDocuments(owner.id, query, { NODE_ENV: "test" })).total, 0, "Previously extracted quarantine pages cannot expose search snippets");
  await prisma.documentVersion.update({ where: { id: processed.id }, data: { malwareScan: "CLEAN" } });

  const mismatch = await fixture("changed storage", "0".repeat(64));
  await worker.runOnce();
  const corrupt = await prisma.documentVersion.findUniqueOrThrow({ where: { id: mismatch.version.id }, include: { job: true, pages: true } });
  assert.equal(corrupt.malwareScan, "ERROR");
  assert.equal(corrupt.job?.status, "FAILED");
  assert.ok(corrupt.job?.deadLetterAt);
  assert.equal(corrupt.pages.length, 0);
  assert.ok(await prisma.dmsOutbox.findUnique({ where: { uniqueKey: `notification:processing-failed:${mismatch.job.id}:1` } }), "Permanent checksum failure commits a durable notification");

  const infected = await fixture("EICAR-STANDARD-ANTIVIRUS-TEST-FILE");
  await worker.runOnce();
  assert.equal((await prisma.documentVersion.findUniqueOrThrow({ where: { id: infected.version.id } })).malwareScan, "INFECTED");

  const stalled = await fixture("download timeout fixture");
  let cancelled = false;
  const stalledWorker = new DocumentWorker({ ...config, DMS_PROCESSING_TIMEOUT_MS: 1000 }, {
    get: async () => new Response(new ReadableStream({ cancel: () => { cancelled = true; } })),
  } as unknown as DocumentStorage);
  const started = Date.now();
  await stalledWorker.runOnce();
  assert.ok(cancelled && Date.now() - started < 3000, "A stalled body download is cancelled within the job deadline");
  const retry = await prisma.documentJob.findUniqueOrThrow({ where: { id: stalled.job.id } });
  assert.equal(retry.status, "QUEUED");
  assert.equal(retry.deadLetterAt, null);
  assert.equal(await prisma.dmsOutbox.count({ where: { uniqueKey: { startsWith: `notification:processing-failed:${stalled.job.id}` } } }), 0, "Transient failures do not spam notifications");
  assert.ok(retry.nextAttemptAt.getTime() > Date.now() + 1000, "A transient failure uses bounded backoff");
  await prisma.documentJob.update({ where: { id: retry.id }, data: { nextAttemptAt: new Date(0) } });
  await worker.runOnce();
  assert.equal((await prisma.documentVersion.findUniqueOrThrow({ where: { id: stalled.version.id } })).processing, "READY");

  const lastAttempt = await fixture();
  await prisma.documentJob.update({ where: { id: lastAttempt.job.id }, data: { status: "PROCESSING", attempts: 3, leaseToken: randomUUID(), leaseUntil: new Date(0) } });
  await claimDocumentJob(3);
  assert.ok((await prisma.documentJob.findUniqueOrThrow({ where: { id: lastAttempt.job.id } })).deadLetterAt, "Final crashed attempt cannot stay PROCESSING forever");
  assert.equal((await prisma.documentVersion.findUniqueOrThrow({ where: { id: lastAttempt.version.id } })).processing, "FAILED");
  assert.ok(await prisma.dmsOutbox.findUnique({ where: { uniqueKey: `notification:processing-failed:${lastAttempt.job.id}:3` } }), "A crashed final attempt leaves a durable failure notification");

  // Extraction commits a durable intake event; a separate delivery cycle handles it without a browser request.
  const intake = await fixture("Belirsiz belge, kullanıcı doğrulaması gerekli");
  await prisma.sharedSpace.update({ where: { id: space.id }, data: { kind: "INTAKE" } });
  await prisma.intakeRecord.create({ data: { documentId: intake.document.id, sourceSpaceId: space.id } });
  // The previous final-attempt sweep may have claimed an unrelated queued fixture; our item remains first by date.
  await worker.runOnce();
  const event = await prisma.dmsOutbox.findUniqueOrThrow({ where: { uniqueKey: `intake-process:${intake.version.id}` } });
  assert.equal(event.status, "QUEUED");
  await prisma.sharedSpace.update({ where: { id: space.id }, data: { closedAt: new Date() } });
  assert.equal(await worker.runRoutingOutboxOnce(), true);
  assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: event.id } })).status, "QUEUED", "Closing intake must not silently drop the routing event");
  await prisma.sharedSpace.update({ where: { id: space.id }, data: { closedAt: null } });
  await prisma.dmsOutbox.update({ where: { id: event.id }, data: { nextAttemptAt: new Date(0) } });
  assert.equal(await worker.runRoutingOutboxOnce(), true);
  assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: event.id } })).status, "READY");
  assert.equal((await prisma.intakeRecord.findUniqueOrThrow({ where: { documentId: intake.document.id } })).status, "NEEDS_REVIEW");
});
