import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { buildApp } from "../../server/app.js";
import { loadConfig } from "../../server/config.js";
import { DocumentStorage, documentStoragePath } from "../../server/dms/storage.js";
import { AppError } from "../../server/lib/errors.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { assertNoActiveStorageOperation, beginStorageOperation, markStorageWritten } from "../../server/services/storage-operations.js";
import { inspectDocumentStorage, recoverStorageOperations } from "../../server/services/storage-recovery.js";
import { resolveStorageReceipt, retryStorageReview } from "../../server/services/storage-resolution.js";
import { startFakeNextcloud } from "../support/fake-nextcloud.js";

test("durable storage: atomic receipts, cross-FileHub quota reservations, unknown PUT recovery, MOVE rollback and drift evidence", { timeout: 60000 }, async (t) => {
  const existing = await prisma.sharedSpace.aggregate({ _max: { nextcloudFolderId: true } });
  const fake = await startFakeNextcloud({ serviceUser: process.env.NEXTCLOUD_SERVICE_USER, firstGroupFolderId: Math.max(2_000_000, (existing._max.nextcloudFolderId ?? 0) + 1) });
  let failAfterPut = false;
  const proxy = createServer((request, response) => {
    const ambiguous = failAfterPut && request.method === "PUT" && request.url!.includes(".belge-merkezi");
    if (ambiguous) failAfterPut = false;
    const upstream = httpRequest(new URL(request.url!, fake.url), { method: request.method, headers: { ...request.headers, host: new URL(fake.url).host } }, (result) => {
      if (ambiguous) { result.resume(); result.once("end", () => { response.writeHead(503); response.end(); }); }
      else { response.writeHead(result.statusCode!, result.headers); result.pipe(response); }
    });
    upstream.once("error", () => response.destroy()); request.pipe(upstream);
  });
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const config = loadConfig({ ...process.env, NODE_ENV: "test", NEXTCLOUD_URL: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`, DMS_PROCESSING_MODE: "legacy" });
  const app = await buildApp(config);
  const storage = new DocumentStorage(new NextcloudClient(config));
  const suffix = randomUUID().slice(0, 8);
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const owner = await prisma.user.create({ data: { username: `storage.owner.${suffix}`, displayName: "Storage recovery", passwordHash: admin.passwordHash, quotaBytes: 1024n ** 3n } });
  const ownedOperations: string[] = [];
  t.after(async () => {
    // Journal evidence is retained. Test-owned unresolved intents are recovered before disabling fixtures.
    for (const id of ownedOperations) {
      const operation = await prisma.storageOperation.findUnique({ where: { id } });
      if (operation && ["PENDING", "WRITTEN", "RECOVERING"].includes(operation.status)) {
        await prisma.storageOperation.update({ where: { id }, data: { leaseExpiresAt: new Date(0), nextAttemptAt: new Date(0) } });
        await recoverStorageOperations(storage, { operationId: id });
      }
    }
    await app.close(); proxy.closeAllConnections(); await new Promise<void>((resolve) => proxy.close(() => resolve())); await fake.close();
    await prisma.document.updateMany({ where: { createdById: owner.id }, data: { deletedAt: new Date() } });
    await prisma.sharedSpace.updateMany({ where: { ownerId: owner.id }, data: { deletedAt: new Date() } });
    await prisma.user.update({ where: { id: owner.id }, data: { status: "DISABLED" } });
  });
  const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: owner.username, password: process.env.SYSTEM_ADMIN_TEST_PASSWORD!, remember: false } });
  assert.equal(login.statusCode, 200, login.body);
  const headers = { cookie: String(login.headers["set-cookie"]).split(";")[0], "x-csrf-token": login.json<{ csrfToken: string }>().csrfToken, host: "localhost:3002", origin: "http://localhost:3002" };
  const createSpace = async (name: string) => {
    const response = await app.inject({ method: "POST", url: "/api/spaces", headers, payload: { name: `${name} ${suffix}`, quotaBytes: "256", visibility: "PRIVATE" } });
    assert.equal(response.statusCode, 201, response.body);
    return prisma.sharedSpace.findUniqueOrThrow({ where: { id: response.json<{ id: string }>().id } });
  };
  const source = await createSpace("Storage source"), target = await createSpace("Storage target");
  // Legacy finalization has an unknown external result. Even an expired session
  // must retain its reservation and may not be silently replayed or cancelled.
  const legacyFinalizing = await prisma.uploadSession.create({ data: {
    userId: owner.id, spaceId: source.id, targetPath: "legacy-finalizing.txt", filename: "legacy-finalizing.txt",
    fileSize: 200n, uploadedBytes: 200n, lastModified: 0n, fingerprint: "f".repeat(64), nextcloudUploadId: `legacy-${randomUUID()}`,
    chunkSize: 200, nextChunk: 1, status: "FINALIZING", conflictStrategy: "REPLACE", expiresAt: new Date(0),
  } });
  const blockedCore = await app.inject({ method: "POST", url: "/api/uploads", headers, payload: { spaceId: source.id, filename: "reserved.txt", fileSize: "100", lastModified: "0", fingerprint: "a".repeat(64) } });
  assert.equal(blockedCore.statusCode, 422, blockedCore.body);
  assert.equal(blockedCore.json<{ error: { code: string } }>().error.code, "SPACE_QUOTA_EXCEEDED");
  for (const [method, url] of [["POST", `/api/uploads/${legacyFinalizing.id}/complete`], ["DELETE", `/api/uploads/${legacyFinalizing.id}`]] as const) {
    const response = await app.inject({ method, url, headers });
    assert.equal(response.statusCode, 409, response.body);
    assert.equal(response.json<{ error: { code: string } }>().error.code, "UPLOAD_FINALIZING_REVIEW_REQUIRED");
  }
  assert.equal((await app.inject({ method: "PATCH", url: `/api/spaces/${source.id}`, headers, payload: { quotaBytes: "512" } })).statusCode, 409);
  assert.equal((await app.inject({ method: "POST", url: `/api/spaces/${source.id}/close`, headers })).statusCode, 409);
  assert.equal((await prisma.uploadSession.findUniqueOrThrow({ where: { id: legacyFinalizing.id } })).status, "FINALIZING");
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).closedAt, null);
  // Explicitly retire only this synthetic fixture so the following recovery tests are independent.
  await prisma.uploadSession.update({ where: { id: legacyFinalizing.id }, data: { status: "CANCELLED" } });
  const upload = async (bytes: Buffer, uploadId = randomUUID()) => {
    const boundary = randomUUID();
    return app.inject({ method: "POST", url: "/api/dms/documents", headers: { ...headers, "content-type": `multipart/form-data; boundary=${boundary}` }, payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="spaceId"\r\n\r\n${source.id}\r\n--${boundary}\r\nContent-Disposition: form-data; name="uploadId"\r\n\r\n${uploadId}\r\n--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n${JSON.stringify({ title: `Journal ${uploadId}`, type: "Diğer" })}\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="journal.txt"\r\nContent-Type: text/plain\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]) });
  };
  const bytes = Buffer.from("original journal bytes");
  const uploaded = await upload(bytes); assert.equal(uploaded.statusCode, 201, uploaded.body);
  const document = await prisma.document.findUniqueOrThrow({ where: { id: uploaded.json<{ id: string }>().id } });
  const committed = await prisma.storageOperation.findFirstOrThrow({ where: { documentId: document.id } });
  assert.equal(committed.status, "COMMITTED"); assert.equal(committed.bytes, BigInt(bytes.length));
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, BigInt(bytes.length));
  const utcDefaults = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Istanbul'");
    return tx.storageOperation.create({ data: { documentId: randomUUID(), kind: "PUT", status: "COMMITTED", targetSpaceId: source.id, targetMount: source.nextcloudMountPoint!, storagePath: "fixture-only", versionId: randomUUID(), bytes: 0n, leaseToken: randomUUID(), leaseExpiresAt: new Date() } });
  });
  assert.ok(Math.abs(utcDefaults.createdAt.getTime() - Date.now()) < 10_000, "Non-UTC SQL sessions must preserve UTC createdAt");
  assert.ok(Math.abs(utcDefaults.nextAttemptAt.getTime() - Date.now()) < 10_000, "Non-UTC SQL sessions must not delay nextAttemptAt by timezone offset");
  const makePut = async (length: number) => {
    const id = randomUUID(), versionId = randomUUID();
    const operation = await beginStorageOperation({ kind: "PUT", documentId: id, actorId: owner.id, targetSpaceId: source.id, targetMount: source.nextcloudMountPoint!, storagePath: documentStoragePath(id, versionId, "pending.txt"), versionId, bytes: BigInt(length) });
    ownedOperations.push(operation.id); return operation;
  };
  const pending = await makePut(200);
  await assert.rejects(makePut(100), (error: unknown) => error instanceof AppError && error.code === "SPACE_QUOTA_EXCEEDED");
  await assert.rejects(beginStorageOperation({ kind: "PUT", documentId: pending.documentId, targetSpaceId: source.id, targetMount: source.nextcloudMountPoint!, storagePath: pending.storagePath!, versionId: pending.versionId!, bytes: 1n }), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_STORAGE_BUSY");
  await storage.put(source.nextcloudMountPoint!, pending.storagePath!, Buffer.alloc(200, 65), "text/plain");
  const usage = await app.inject({ method: "GET", url: `/api/spaces/${source.id}/usage`, headers });
  assert.equal(usage.statusCode, 200, usage.body); assert.equal(usage.json<{ usedBytes: string }>().usedBytes, String(bytes.length), "Uncommitted physical bytes must not enter committed usage");
  assert.equal((await app.inject({ method: "PATCH", url: `/api/spaces/${source.id}`, headers, payload: { quotaBytes: "512" } })).json<{ error: { code: string } }>().error.code, "SPACE_STORAGE_BUSY");
  const coreAdmission = await app.inject({ method: "POST", url: "/api/uploads", headers, payload: { spaceId: source.id, filename: "core.txt", fileSize: "100", lastModified: "0", fingerprint: "1".repeat(64) } });
  assert.equal(coreAdmission.statusCode, 422, coreAdmission.body);
  const expire = (id: string) => prisma.storageOperation.update({ where: { id }, data: { leaseExpiresAt: new Date(0), nextAttemptAt: new Date(0) } });
  await expire(pending.id);
  const recovered = await recoverStorageOperations(storage, { operationId: pending.id }); assert.equal(recovered.recovered, 1);
  assert.equal(fake.readGroupFile(source.nextcloudMountPoint!, pending.storagePath!), null);
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: pending.id } })).status, "ROLLED_BACK");
  // Simulate a provider completing the cancelled PUT late. The next sweep removes only its known path.
  await storage.put(source.nextcloudMountPoint!, pending.storagePath!, Buffer.alloc(200, 66), "text/plain");
  await prisma.storageOperation.update({ where: { id: pending.id }, data: { nextAttemptAt: new Date(0) } });
  assert.equal((await recoverStorageOperations(storage, { operationId: pending.id })).swept, 1);
  assert.equal(fake.readGroupFile(source.nextcloudMountPoint!, pending.storagePath!), null);
  assert.equal((await app.inject({ method: "PATCH", url: `/api/spaces/${source.id}`, headers, payload: { quotaBytes: "512" } })).statusCode, 200);

  const child = fork(new URL("../fixtures/storage-put-crash-child.ts", import.meta.url), [], { execArgv: ["--import", "tsx"], env: { ...process.env, NEXTCLOUD_URL: config.NEXTCLOUD_URL, STORAGE_FIXTURE_SPACE_ID: source.id, STORAGE_FIXTURE_ACTOR_ID: owner.id }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let errors = ""; child.stderr!.on("data", (chunk) => { errors = (errors + String(chunk)).slice(-2000); });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });
  const exited = once(child, "exit");
  const crashProof = await Promise.race([once(child, "message").then(([value]) => value as { id: string; documentId: string; storagePath: string; bytes: number }), exited.then(() => { throw new Error(`Storage fixture exited before write: ${errors}`); })]);
  ownedOperations.push(crashProof.id); child.kill("SIGKILL"); assert.deepEqual(await exited, [null, "SIGKILL"]);
  assert.ok(fake.readGroupFile(source.nextcloudMountPoint!, crashProof.storagePath));
  assert.equal(await prisma.document.findUnique({ where: { id: crashProof.documentId } }), null);
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: crashProof.id } })).status, "PENDING");
  await expire(crashProof.id); assert.equal((await recoverStorageOperations(storage, { operationId: crashProof.id })).recovered, 1);
  assert.equal(fake.readGroupFile(source.nextcloudMountPoint!, crashProof.storagePath), null);

  const ambiguousId = randomUUID(); failAfterPut = true;
  const ambiguous = await upload(Buffer.from("provider wrote but receipt was lost"), ambiguousId); assert.equal(ambiguous.statusCode, 502, ambiguous.body);
  assert.equal(await prisma.document.findUnique({ where: { id: ambiguousId } }), null);
  const intent = await prisma.storageOperation.findFirstOrThrow({ where: { documentId: ambiguousId } }); ownedOperations.push(intent.id);
  assert.equal(intent.status, "RECOVERING"); assert.ok(fake.readGroupFile(source.nextcloudMountPoint!, intent.storagePath!));
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, BigInt(bytes.length));
  await expire(intent.id);
  const unavailable = { delete: async () => { throw new AppError(503, "NEXTCLOUD_UNAVAILABLE", "offline"); } } as unknown as DocumentStorage;
  assert.equal((await recoverStorageOperations(unavailable, { operationId: intent.id })).failed, 1);
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: intent.id } })).status, "RECOVERING", "A failed recovery retains the lock and reservation");
  await expire(intent.id); assert.equal((await recoverStorageOperations(storage, { operationId: intent.id })).recovered, 1);
  assert.equal(fake.readGroupFile(source.nextcloudMountPoint!, intent.storagePath!), null);

  const move = await beginStorageOperation({ kind: "MOVE", documentId: document.id, actorId: owner.id, sourceSpaceId: source.id, targetSpaceId: target.id, sourceMount: source.nextcloudMountPoint!, targetMount: target.nextcloudMountPoint!, bytes: BigInt(bytes.length), expectedRevision: document.revision }); ownedOperations.push(move.id);
  await storage.moveDocumentFolder(source.nextcloudMountPoint!, document.id, target.nextcloudMountPoint!); await markStorageWritten(move);
  await assert.rejects(prisma.$transaction((tx) => assertNoActiveStorageOperation(tx, document.id)), (error: unknown) => error instanceof AppError && error.code === "DOCUMENT_STORAGE_BUSY");
  await expire(move.id); assert.equal((await recoverStorageOperations(storage, { operationId: move.id })).recovered, 1);
  assert.equal((await prisma.document.findUniqueOrThrow({ where: { id: document.id } })).spaceId, source.id);
  assert.equal(await storage.folderExists(source.nextcloudMountPoint!, document.id), true); assert.equal(await storage.folderExists(target.nextcloudMountPoint!, document.id), false);
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: target.id } })).usedBytes, 0n);
  await storage.moveDocumentFolder(source.nextcloudMountPoint!, document.id, target.nextcloudMountPoint!);
  await prisma.storageOperation.update({ where: { id: move.id }, data: { nextAttemptAt: new Date(0) } });
  assert.equal((await recoverStorageOperations(storage, { operationId: move.id })).recovered, 1, "A late provider MOVE is repaired under a newly reclaimed document lock");
  assert.equal(await storage.folderExists(source.nextcloudMountPoint!, document.id), true);
  const version = await prisma.documentVersion.findUniqueOrThrow({ where: { id: document.currentVersionId! } });
  assert.equal(createHash("sha256").update(fake.readGroupFile(source.nextcloudMountPoint!, version.storagePath)!).digest("hex"), version.sha256);
  const moveChild = fork(new URL("../fixtures/storage-put-crash-child.ts", import.meta.url), [], { execArgv: ["--import", "tsx"], env: { ...process.env, NEXTCLOUD_URL: config.NEXTCLOUD_URL, STORAGE_FIXTURE_KIND: "MOVE", STORAGE_FIXTURE_SPACE_ID: source.id, STORAGE_FIXTURE_TARGET_ID: target.id, STORAGE_FIXTURE_DOCUMENT_ID: document.id, STORAGE_FIXTURE_ACTOR_ID: owner.id }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let moveErrors = ""; moveChild.stderr!.on("data", (chunk) => { moveErrors = (moveErrors + String(chunk)).slice(-2000); });
  t.after(() => { if (moveChild.exitCode === null && moveChild.signalCode === null) moveChild.kill("SIGKILL"); });
  const moveExited = once(moveChild, "exit");
  const moveCrash = await Promise.race([once(moveChild, "message").then(([value]) => value as { id: string; documentId: string }), moveExited.then(() => { throw new Error(`Move fixture exited before physical MOVE: ${moveErrors}`); })]);
  ownedOperations.push(moveCrash.id); moveChild.kill("SIGKILL"); assert.deepEqual(await moveExited, [null, "SIGKILL"]);
  assert.equal(await storage.folderExists(source.nextcloudMountPoint!, document.id), false); assert.equal(await storage.folderExists(target.nextcloudMountPoint!, document.id), true);
  await expire(moveCrash.id); assert.equal((await recoverStorageOperations(storage, { operationId: moveCrash.id })).recovered, 1);
  assert.equal(await storage.folderExists(source.nextcloudMountPoint!, document.id), true); assert.equal(await storage.folderExists(target.nextcloudMountPoint!, document.id), false);
  assert.ok(fake.readGroupFile(source.nextcloudMountPoint!, version.storagePath)!.equals(bytes));
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, BigInt(bytes.length));
  await storage.put(source.nextcloudMountPoint!, `.belge-merkezi/${document.id}/${randomUUID()}_unknown.txt`, Buffer.from("unknown"), "text/plain");
  const drift = await inspectDocumentStorage(storage, document.id, source.nextcloudMountPoint!);
  assert.deepEqual(drift.missing, []); assert.deepEqual(drift.sizeMismatch, []); assert.equal(drift.untracked.length, 1);
  assert.equal(drift.expectedBytes, String(bytes.length)); assert.ok(BigInt(drift.physicalBytes) > BigInt(drift.expectedBytes));
  // Corrupt only a fixture journal status, imitating a restored receipt mismatch; valid bytes must survive.
  await prisma.storageOperation.update({ where: { id: committed.id }, data: { status: "RECOVERING", leaseExpiresAt: new Date(0), nextAttemptAt: new Date(0) } });
  assert.equal((await recoverStorageOperations(storage, { operationId: committed.id })).reviewRequired, 1);
  assert.ok(fake.readGroupFile(source.nextcloudMountPoint!, version.storagePath)!.equals(bytes));
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: committed.id } })).lastErrorCode, "REFERENCED_OBJECT_PRESERVED");
  const nextcloud = new NextcloudClient(config);
  await assert.rejects(resolveStorageReceipt(storage, nextcloud, committed.id, owner.id, "Yetkisiz makbuz düzeltmesi"), (error: unknown) => error instanceof AppError && error.code === "STORAGE_OPERATOR_REQUIRED");
  await assert.rejects(resolveStorageReceipt(storage, nextcloud, committed.id, admin.id, "Makbuz denetimi"), (error: unknown) => error instanceof AppError && error.code === "SPACE_USAGE_INCONSISTENT");
  await resolveStorageReceipt(storage, nextcloud, committed.id, admin.id, "Tutarlı dosya hashleri doğrulandı; açık kota mutabakatı", { reconcileQuota: true });
  assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: committed.id } })).status, "COMMITTED");
  assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, BigInt(bytes.length + 7));
  assert.equal((await prisma.activityLog.count({ where: { objectId: document.id, action: "DOCUMENT_STORAGE_RECEIPT_RESOLVED" } })), 1);
  assert.ok(fake.readGroupFile(source.nextcloudMountPoint!, version.storagePath)!.equals(bytes), "Resolution preserves every valid object");
  // Explicit retry cannot blindly release an ambiguous MOVE lock. Both locations remain intact.
  const uncertain = await beginStorageOperation({ kind: "MOVE", documentId: document.id, actorId: owner.id, sourceSpaceId: source.id, targetSpaceId: target.id, sourceMount: source.nextcloudMountPoint!, targetMount: target.nextcloudMountPoint!, bytes: BigInt(bytes.length), expectedRevision: document.revision });
  await storage.put(target.nextcloudMountPoint!, version.storagePath, bytes, "text/plain");
  await expire(uncertain.id); assert.equal((await recoverStorageOperations(storage, { operationId: uncertain.id })).reviewRequired, 1);
  await assert.rejects(retryStorageReview(uncertain.id, owner.id, "İncelemeyi tekrar dene"), (error: unknown) => error instanceof AppError && error.code === "STORAGE_OPERATOR_REQUIRED");
  await retryStorageReview(uncertain.id, admin.id, "Kaynak ve hedef kanıtını tekrar incele");
  assert.equal((await recoverStorageOperations(storage, { operationId: uncertain.id })).reviewRequired, 1);
  assert.ok(fake.readGroupFile(source.nextcloudMountPoint!, version.storagePath)!.equals(bytes)); assert.ok(fake.readGroupFile(target.nextcloudMountPoint!, version.storagePath)!.equals(bytes));
});
