import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { loadConfig } from "../../server/config.js";
import type { DocumentStorage } from "../../server/dms/storage.js";
import { prisma } from "../../server/lib/prisma.js";
import { claimDocumentJob, DocumentWorker, failDocumentJob, finishDocumentJob, renewDocumentJob, renewRoutingOutboxLease, type ClaimedDocumentJob } from "../../server/services/document-worker.js";
import { listDocuments } from "../../server/services/documents.js";

// This fixture's storage only contains its extraction files. Other integration tests may
// leave valid routing events; they must not consume an extraction assertion's runOnce.
class ExtractionFixtureWorker extends DocumentWorker {
  override async runRoutingOutboxOnce(): Promise<boolean> { return false; }
}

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
    // TIMESTAMP(3) can round the default slightly ahead of transaction now(). Make only
    // this fixture explicitly due after validating that default; priority alone is insufficient.
    await prisma.documentJob.update({ where: { id: job.id }, data: { nextAttemptAt: new Date(0) } });
    stored.set(version.storagePath, bytes);
    return { document, version, job };
  };
  t.after(async () => {
    await prisma.document.updateMany({ where: { spaceId: space.id }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } });
    await prisma.$disconnect();
  });
  const downloaded: string[] = [];
  const storage = { get: async (_mount: string, storagePath: string) => {
    downloaded.push(storagePath);
    assert.ok(stored.has(storagePath), "Extraction fixture must never read a foreign job's storage");
    return new Response(new Uint8Array(stored.get(storagePath)!));
  } } as unknown as DocumentStorage;
  const worker = new ExtractionFixtureWorker(config, storage);
  const processVersion = async (versionId: string) => {
    const before = await prisma.documentJob.findUniqueOrThrow({ where: { versionId }, select: { id: true, status: true, attempts: true, nextAttemptAt: true } });
    const version = await prisma.documentVersion.findUniqueOrThrow({ where: { id: versionId }, select: { storagePath: true } });
    const offset = downloaded.length;
    assert.equal(before.status, "QUEUED", JSON.stringify(before));
    assert.ok(before.nextAttemptAt.getTime() <= Date.now(), JSON.stringify(before));
    assert.equal(await worker.runOnce(), true, `Expected due fixture job ${before.id}`);
    assert.deepEqual(downloaded.slice(offset), [version.storagePath], `Expected claim of fixture job ${before.id}; before=${JSON.stringify(before)}`);
  };

  const routingLeaseToken = randomUUID();
  const routingLease = await prisma.dmsOutbox.create({ data: {
    uniqueKey: `routing-lease-test:${randomUUID()}`, eventName: "INTAKE_PROCESSING_COMPLETED", payload: {},
    status: "PROCESSING", leaseToken: routingLeaseToken, leaseUntil: new Date(Date.now() + 60_000),
  } });
  t.after(async () => { await prisma.dmsOutbox.delete({ where: { id: routingLease.id } }); });
  assert.equal(await renewRoutingOutboxLease(routingLease.id, routingLeaseToken), true);
  assert.ok((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: routingLease.id } })).leaseUntil!.getTime() > Date.now() + 290_000);
  assert.equal(await renewRoutingOutboxLease(routingLease.id, randomUUID()), false, "A stale routing worker cannot renew another token");
  await prisma.dmsOutbox.update({ where: { id: routingLease.id }, data: { leaseUntil: new Date(0) } });
  assert.equal(await renewRoutingOutboxLease(routingLease.id, routingLeaseToken), false, "An expired routing worker cannot revive its lease");
  await prisma.dmsOutbox.update({ where: { id: routingLease.id }, data: { status: "READY", completedAt: new Date(), leaseToken: null, leaseUntil: null } });

  // A physical MOVE/PUT in progress must not consume extraction retries or race GET.
  const busy = await fixture("storage reservation blocks processing");
  const storageOperation = await prisma.storageOperation.create({ data: {
    documentId: busy.document.id, kind: "PUT", targetSpaceId: space.id, targetMount: "worker-fixture",
    versionId: randomUUID(), storagePath: `.belge-merkezi/${busy.document.id}/${randomUUID()}.txt`,
    bytes: 10n, leaseToken: randomUUID(), leaseExpiresAt: new Date(Date.now() + 300_000),
  } });
  const otherClaim = await claimDocumentJob(3);
  assert.notEqual(otherClaim?.id, busy.job.id, "A live storage journal blocks its extraction claim even when unrelated jobs remain queued");
  if (otherClaim) {
    // Keep-mode regression fixtures may leave independent queued work. Release only our exact
    // acquired token, without changing that version or consuming one of its retry attempts.
    const released = await prisma.documentJob.updateMany({
      where: { id: otherClaim.id, leaseToken: otherClaim.leaseToken, status: "PROCESSING" },
      data: { status: "QUEUED", attempts: { decrement: 1 }, leaseToken: null, leaseUntil: null },
    });
    assert.equal(released.count, 1);
  }
  assert.equal((await prisma.documentJob.findUniqueOrThrow({ where: { id: busy.job.id } })).attempts, 0);
  await prisma.storageOperation.update({ where: { id: storageOperation.id }, data: { status: "ROLLED_BACK", completedAt: new Date() } });
  const unblocked = await claimDocumentJob(3);
  assert.equal(unblocked?.id, busy.job.id);
  assert.ok(unblocked);
  await failDocumentJob(unblocked, 3, "fixture complete", true);
  await prisma.document.update({ where: { id: busy.document.id }, data: { deletedAt: new Date() } });
  await prisma.storageOperation.delete({ where: { id: storageOperation.id } });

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
  await processVersion(recovered.versionId);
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
  await processVersion(mismatch.version.id);
  const corrupt = await prisma.documentVersion.findUniqueOrThrow({ where: { id: mismatch.version.id }, include: { job: true, pages: true } });
  assert.equal(corrupt.malwareScan, "ERROR");
  assert.equal(corrupt.job?.status, "FAILED");
  assert.ok(corrupt.job?.deadLetterAt);
  assert.equal(corrupt.pages.length, 0);
  assert.ok(await prisma.dmsOutbox.findUnique({ where: { uniqueKey: `notification:processing-failed:${mismatch.job.id}:1` } }), "Permanent checksum failure commits a durable notification");

  const infected = await fixture("EICAR-STANDARD-ANTIVIRUS-TEST-FILE");
  await processVersion(infected.version.id);
  assert.equal((await prisma.documentVersion.findUniqueOrThrow({ where: { id: infected.version.id } })).malwareScan, "INFECTED");

  const stalled = await fixture("download timeout fixture");
  let cancelled = false;
  const stalledWorker = new ExtractionFixtureWorker({ ...config, DMS_PROCESSING_TIMEOUT_MS: 1000 }, {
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
  await processVersion(stalled.version.id);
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
  await processVersion(intake.version.id);
  const event = await prisma.dmsOutbox.findUniqueOrThrow({ where: { uniqueKey: `intake-process:${intake.version.id}` } });
  const routingWorker = new DocumentWorker(config, storage);
  assert.equal(event.status, "QUEUED");
  await prisma.sharedSpace.update({ where: { id: space.id }, data: { closedAt: new Date() } });
  assert.equal(await routingWorker.runRoutingOutboxOnce(event.id), true);
  assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: event.id } })).status, "QUEUED", "Closing intake must not silently drop the routing event");
  await prisma.sharedSpace.update({ where: { id: space.id }, data: { closedAt: null } });
  await prisma.dmsOutbox.update({ where: { id: event.id }, data: { nextAttemptAt: new Date(0) } });
  assert.equal(await routingWorker.runRoutingOutboxOnce(event.id), true);
  assert.equal((await prisma.dmsOutbox.findUniqueOrThrow({ where: { id: event.id } })).status, "READY");
  assert.equal((await prisma.intakeRecord.findUniqueOrThrow({ where: { documentId: intake.document.id } })).status, "NEEDS_REVIEW");
});
