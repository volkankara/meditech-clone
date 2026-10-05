import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import type { FastifyRequest } from "fastify";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { archiveFolder, assertArchiveArtifact, beginArchiveUpload, cancelArchiveJob, expireArchiveJobs, markArchiveProviderCompleted, markArchiveUploadStarted, markArchiveWritten, publishArchive, recoverArchiveObjects, requestArchiveRecovery, retryArchiveReview, verifyArchiveObject } from "../../server/services/archive-operations.js";
import { startFakeNextcloud } from "../support/fake-nextcloud.js";

test("archive journal preserves publication, fences concurrent recovery, holds uncertain quota and conditionally cleans proven objects", { timeout: 60_000 }, async (t) => {
  const fake = await startFakeNextcloud({ serviceUser: process.env.NEXTCLOUD_SERVICE_USER, serviceQuotaBytes: 4096 });
  const config = loadConfig({ ...process.env, NODE_ENV: "test", NEXTCLOUD_URL: fake.url });
  const nextcloud = new NextcloudClient(config), signal = AbortSignal.timeout(55_000);
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const suffix = randomUUID().slice(0, 8);
  const owner = await prisma.user.create({ data: { username: `archive.journal.${suffix}`, displayName: "Archive journal fixture", passwordHash: admin.passwordHash } });
  const space = await prisma.sharedSpace.create({ data: { name: `Archive recovery ${suffix}`, ownerId: owner.id, quotaBytes: 1n, usedBytes: 1n, provisioningStatus: "ACTIVE" } });
  t.after(async () => { await fake.close(); await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } }); await prisma.user.update({ where: { id: owner.id }, data: { status: "DISABLED" } }); });
  await nextcloud.ensureServiceFolder(archiveFolder, signal);
  const make = async (bytes: Buffer) => {
    const token = randomUUID();
    const job = await prisma.archiveJob.create({ data: { spaceId: space.id, requestedById: owner.id, status: "PROCESSING", leaseToken: token, leaseUntil: new Date(Date.now() + 90_000) } });
    const lease = { jobId: job.id, token };
    const operation = await beginArchiveUpload(config, nextcloud, lease, BigInt(bytes.length), createHash("sha256").update(bytes).digest("hex"), signal);
    return { job, lease, operation };
  };
  const write = async (fixture: Awaited<ReturnType<typeof make>>, bytes: Buffer) => {
    await markArchiveUploadStarted(fixture.operation);
    await nextcloud.uploadServiceFile(fixture.operation.resultRef, Readable.from([bytes]), bytes.length, signal, false);
    await markArchiveProviderCompleted(fixture.operation);
    const etag = await verifyArchiveObject(nextcloud, fixture.operation.resultRef, BigInt(bytes.length), fixture.operation.sha256!, signal);
    await markArchiveWritten(fixture.operation, etag);
    return etag;
  };
  const bytes = Buffer.from("verified archive journal bytes"), manifest = { version: 1, entries: [] };
  const first = await make(bytes), etag = await write(first, bytes);
  // Recovery is forced to wait for the publication's job lock, then must observe READY.
  let entered!: () => void, release!: () => void;
  const locked = new Promise<void>((resolve) => { entered = resolve; });
  const unlocked = new Promise<void>((resolve) => { release = resolve; });
  const blocker = prisma.$transaction(async (tx) => { await tx.$queryRaw`SELECT "id" FROM "ArchiveJob" WHERE "id" = ${first.job.id}::uuid FOR UPDATE`; entered(); await unlocked; }, { timeout: 10_000 });
  await locked;
  const publication = publishArchive(first.lease, first.operation, manifest, etag);
  await delay(50);
  const recovery = requestArchiveRecovery(first.operation, new Error("lost publication receipt"));
  release(); await blocker; await publication; await recovery;
  const ready = await prisma.archiveJob.findUniqueOrThrow({ where: { id: first.job.id } });
  assert.equal(ready.status, "READY"); assert.equal((await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: first.operation.id } })).phase, "PUBLISHED");
  assert.equal(await assertArchiveArtifact(nextcloud, ready, signal), etag);
  await assert.rejects(prisma.archivePublicationReceipt.update({ where: { operationId: first.operation.id }, data: { etag: "fabricated" } }), "Publication evidence is append-only");
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: space.id } })).usedBytes, 1n, "Service ZIP quota never double-counts DMS/shared-space usage");

  const unknown = await make(Buffer.alloc(200));
  await markArchiveUploadStarted(unknown.operation);
  // No provider object is visible yet: 404 is deliberately insufficient to release this reservation.
  await requestArchiveRecovery(unknown.operation, new Error("unknown PUT response"));
  await recoverArchiveObjects(nextcloud, { signal, limit: 100 });
  const uncertain = await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: unknown.operation.id } });
  assert.equal(uncertain.phase, "REVIEW_REQUIRED"); assert.equal(uncertain.reservedBytes, 200n);
  const crashToken = randomUUID();
  const crashed = await prisma.archiveJob.create({ data: { spaceId: space.id, requestedById: owner.id, status: "PROCESSING", leaseToken: crashToken, leaseUntil: new Date(Date.now() + 90_000) } });
  const child = fork(new URL("../support/archive-crash-child.ts", import.meta.url), [], { execArgv: ["--import", "tsx"], env: { ...process.env, NEXTCLOUD_URL: fake.url, ARCHIVE_CRASH_JOB_ID: crashed.id, ARCHIVE_CRASH_TOKEN: crashToken }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
  t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  let stderr = ""; child.stderr?.on("data", (part: Buffer) => { stderr += part.toString(); });
  const childMessage = await Promise.race([once(child, "message"), once(child, "exit").then(() => { throw new Error(`Archive crash child exited before PUT: ${stderr}`); })]);
  const crashProof = childMessage[0] as { operationId: string; resultRef: string };
  const exited = once(child, "exit"); child.kill("SIGKILL"); const [, exitSignal] = await exited;
  assert.equal(exitSignal, "SIGKILL", "Recovery proof must follow a real forced process crash");
  await prisma.archiveJob.update({ where: { id: crashed.id }, data: { leaseUntil: new Date(0) } });
  await prisma.archiveObjectOperation.update({ where: { id: crashProof.operationId }, data: { leaseUntil: new Date(0), nextAttemptAt: new Date(0) } });
  await recoverArchiveObjects(nextcloud, { signal, limit: 100 });
  const crashState = await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: crashProof.operationId } });
  assert.equal(crashState.phase, "REVIEW_REQUIRED"); assert.ok(crashState.reservedBytes > 0n);
  assert.equal((await prisma.archiveJob.findUniqueOrThrow({ where: { id: crashed.id } })).status, "FAILED");
  assert.equal((await nextcloud.getServiceFileInfo(crashProof.resultRef, signal)).sizeBytes, crashState.sizeBytes, "SIGKILL before DB receipt never blindly deletes a late/unknown provider write");
  const operator = await prisma.user.create({ data: { username: `archive.operator.${suffix}`, displayName: "Recovery operator fixture", passwordHash: admin.passwordHash, role: "SYSTEM_ADMIN" } });
  t.after(async () => { await prisma.user.update({ where: { id: operator.id }, data: { status: "DISABLED" } }); });
  const reason = "Provider administrator verified this PUT is no longer executing";
  await assert.rejects(retryArchiveReview(nextcloud, crashState.id, operator.id, reason, { providerWriteIdleConfirmed: false, signal }), (error: unknown) => (error as { code: string }).code === "ARCHIVE_PROVIDER_IDLE_CONFIRMATION_REQUIRED");
  await assert.rejects(retryArchiveReview(nextcloud, crashState.id, owner.id, reason, { providerWriteIdleConfirmed: true, signal }), (error: unknown) => (error as { statusCode: number }).statusCode === 403);
  await assert.rejects(retryArchiveReview(nextcloud, uncertain.id, operator.id, reason, { providerWriteIdleConfirmed: true, signal }), (error: unknown) => (error as { statusCode: number }).statusCode === 404);
  assert.equal((await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: uncertain.id } })).reservedBytes, 200n, "Even operator idle assertion cannot manufacture missing-object hash/ETag proof");
  const operatorTrigger = `archive_recovery_audit_${suffix}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${operatorTrigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'ARCHIVE_RECOVERY_CONFIRMED' AND NEW."objectId" = '${crashed.id}' THEN RAISE EXCEPTION 'fixture recovery audit failure'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${operatorTrigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${operatorTrigger}"()`);
  try { await assert.rejects(retryArchiveReview(nextcloud, crashState.id, operator.id, reason, { providerWriteIdleConfirmed: true, signal })); }
  finally { await prisma.$executeRawUnsafe(`DROP TRIGGER "${operatorTrigger}" ON "ActivityLog"`); await prisma.$executeRawUnsafe(`DROP FUNCTION "${operatorTrigger}"()`); }
  assert.equal(await prisma.archiveRecoveryReceipt.count({ where: { operationId: crashState.id } }), 0);
  assert.deepEqual(await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: crashState.id } }), crashState, "Normal actor audit failure rolls back technical evidence and cleanup admission together");
  await retryArchiveReview(nextcloud, crashState.id, operator.id, reason, { providerWriteIdleConfirmed: true, signal });
  await recoverArchiveObjects(nextcloud, { operationId: crashState.id, signal });
  assert.equal((await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: crashState.id } })).phase, "DELETED");
  assert.equal((await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: crashState.id } })).reservedBytes, 0n);
  const technical = await prisma.archiveRecoveryReceipt.findUniqueOrThrow({ where: { operationId: crashState.id } });
  assert.ok(!JSON.stringify(technical.evidence).includes(operator.id), "Technical recovery proof is not actor activity");
  await assert.rejects(prisma.archiveRecoveryReceipt.delete({ where: { operationId: crashState.id } }));

  const tooBig = await prisma.archiveJob.create({ data: { spaceId: space.id, requestedById: owner.id, status: "PROCESSING", leaseToken: randomUUID(), leaseUntil: new Date(Date.now() + 90_000) } });
  await assert.rejects(beginArchiveUpload(config, nextcloud, { jobId: tooBig.id, token: tooBig.leaseToken! }, 4000n, "a".repeat(64), signal), (error: unknown) => (error as { code: string }).code === "ARCHIVE_SERVICE_QUOTA_EXCEEDED");
  await prisma.archiveJob.update({ where: { id: tooBig.id }, data: { status: "CANCELLED", leaseToken: null, leaseUntil: null } });

  const failed = await make(bytes); await write(failed, bytes);
  const trigger = `archive_atomic_${suffix}`;
  await prisma.$executeRawUnsafe(`CREATE FUNCTION "${trigger}"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."action" = 'ARCHIVE_READY' AND NEW."objectId" = '${failed.job.id}' THEN RAISE EXCEPTION 'fixture archive publish failure'; END IF; RETURN NEW; END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER "${trigger}" BEFORE INSERT ON "ActivityLog" FOR EACH ROW EXECUTE FUNCTION "${trigger}"()`);
  try { await assert.rejects(publishArchive(failed.lease, failed.operation, manifest, (await nextcloud.getServiceFileInfo(failed.operation.resultRef, signal)).etag)); }
  finally { await prisma.$executeRawUnsafe(`DROP TRIGGER "${trigger}" ON "ActivityLog"`); await prisma.$executeRawUnsafe(`DROP FUNCTION "${trigger}"()`); }
  assert.equal(await prisma.archivePublicationReceipt.count({ where: { operationId: failed.operation.id } }), 0);
  await requestArchiveRecovery(failed.operation, new Error("audit rollback"));
  await recoverArchiveObjects(nextcloud, { signal, limit: 100 });
  assert.equal((await prisma.archiveObjectOperation.findUniqueOrThrow({ where: { id: failed.operation.id } })).phase, "DELETED");
  await assert.rejects(nextcloud.downloadServiceFile(failed.operation.resultRef, signal), (error: unknown) => (error as { statusCode: number }).statusCode === 404);
  assert.deepEqual(Buffer.from(await (await nextcloud.downloadServiceFile(first.operation.resultRef, signal)).arrayBuffer()), bytes);

  // A legacy alias retains a READY reference. Expiration hides only the original and never removes alias bytes.
  const alias = await prisma.archiveJob.create({ data: { spaceId: space.id, requestedById: owner.id, status: "READY", resultRef: ready.resultRef, sizeBytes: ready.sizeBytes } });
  await prisma.archiveJob.update({ where: { id: ready.id }, data: { expiresAt: new Date(0) } });
  await expireArchiveJobs(); await recoverArchiveObjects(nextcloud, { signal, limit: 100 });
  assert.equal((await prisma.archiveJob.findUniqueOrThrow({ where: { id: ready.id } })).resultRef, null);
  assert.equal((await prisma.archiveJob.findUniqueOrThrow({ where: { id: alias.id } })).status, "READY");
  assert.equal((await prisma.archiveObjectOperation.findFirstOrThrow({ where: { archiveJobId: ready.id, kind: "DELETE" } })).errorCode, "ARCHIVE_READY_ALIAS");
  await cancelArchiveJob({ auth: { userId: owner.id } } as FastifyRequest, alias.id);
  assert.deepEqual(Buffer.from(await (await nextcloud.downloadServiceFile(first.operation.resultRef, signal)).arrayBuffer()), bytes, "Cancellation does not eagerly delete before recovery");
});
