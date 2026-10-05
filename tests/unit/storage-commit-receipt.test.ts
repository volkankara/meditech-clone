import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { StorageOperation } from "@prisma/client";
import test from "node:test";
import { buildStorageCommitSnapshot, storageCommitFingerprint, storageCommitSnapshotSchema } from "../../server/dms/storage-commit-receipt.js";
import { AppError } from "../../server/lib/errors.js";

const fixture = () => {
  const documentId = randomUUID(), versionId = randomUUID(), targetSpaceId = randomUUID();
  const operation: StorageOperation = { id: randomUUID(), actorId: randomUUID(), documentId, versionId, targetSpaceId, sourceSpaceId: null,
    kind: "PUT", status: "WRITTEN", sourceMount: null, targetMount: "Human-readable mount", storagePath: `.belge-merkezi/${documentId}/${versionId}_private-filename.txt`, bytes: 5n,
    expectedRevision: null, leaseToken: randomUUID(), leaseExpiresAt: new Date(), nextAttemptAt: new Date(), attempts: 0, lastErrorCode: null, createdAt: new Date(), updatedAt: new Date(), completedAt: null };
  const document = { id: documentId, spaceId: targetSpaceId, revision: 1, currentVersionId: versionId };
  const versions = [{ id: versionId, documentId, storagePath: operation.storagePath!, sha256: "a".repeat(64), size: 5n }];
  return { operation, document, versions };
};

test("technical commit snapshots are actor-free, strict, stable and bind exact journal/domain/file evidence", () => {
  const { operation, document, versions } = fixture();
  const snapshot = buildStorageCommitSnapshot(operation, document, versions);
  const text = JSON.stringify(snapshot);
  assert.ok(!text.includes(operation.actorId!) && !text.includes("private-filename") && !text.includes(operation.targetMount));
  assert.equal(storageCommitFingerprint(snapshot), storageCommitFingerprint({ objects: snapshot.objects, document: snapshot.document, operation: snapshot.operation, format: snapshot.format }));
  assert.equal(storageCommitSnapshotSchema.safeParse({ ...snapshot, actorId: operation.actorId }).success, false);
  for (const altered of [{ ...operation, bytes: 6n }, { ...operation, versionId: randomUUID() }, { ...operation, storagePath: ".belge-merkezi/wrong.txt" }, { ...operation, targetSpaceId: randomUUID() }]) {
    assert.throws(() => buildStorageCommitSnapshot(altered, document, versions), (error: unknown) => error instanceof AppError && error.code === "STORAGE_RECEIPT_UNPROVEN");
  }
  assert.throws(() => buildStorageCommitSnapshot(operation, { ...document, revision: 2 }, versions));
  assert.throws(() => buildStorageCommitSnapshot(operation, document, [{ ...versions[0], sha256: "not-a-hash" }]));
});

test("MOVE commit evidence deduplicates physical paths, retains current-version binding and rejects divergent aliases", () => {
  const { operation, document, versions } = fixture();
  const copiedId = randomUUID(), otherId = randomUUID();
  const move = { ...operation, kind: "MOVE", sourceSpaceId: randomUUID(), sourceMount: "source", versionId: null, storagePath: null, expectedRevision: 1, bytes: 11n };
  const current = { ...document, revision: 2, currentVersionId: copiedId };
  const files = [...versions, { ...versions[0], id: copiedId }, { ...versions[0], id: otherId, storagePath: `.belge-merkezi/${document.id}/${otherId}_other.txt`, size: 6n }];
  const snapshot = buildStorageCommitSnapshot(move, current, files);
  assert.equal(snapshot.objects.length, 2); assert.equal(snapshot.operation.bytes, "11");
  assert.equal(storageCommitFingerprint(snapshot), storageCommitFingerprint(buildStorageCommitSnapshot(move, current, files.toReversed())));
  assert.throws(() => buildStorageCommitSnapshot(move, current, [...files, { ...versions[0], id: randomUUID(), sha256: "b".repeat(64) }]));
  assert.throws(() => buildStorageCommitSnapshot(move, { ...current, currentVersionId: randomUUID() }, files));
});
