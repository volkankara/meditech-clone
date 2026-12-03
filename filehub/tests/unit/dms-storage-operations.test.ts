import assert from "node:assert/strict";
import test from "node:test";
import { DocumentStorage } from "../../server/dms/storage.js";
import { activeStorageOperationStatuses, moveRecoveryDecision, storageOperationLeaseMs, storageWriteDeadlineMs } from "../../server/dms/storage-operations.js";
import { AppError } from "../../server/lib/errors.js";
import type { NextcloudClient } from "../../server/nextcloud/client.js";

test("storage recovery never guesses ambiguous MOVE location or overwrites a changed domain owner", () => {
  assert.equal(moveRecoveryDecision(true, false, "source", "source", "target"), "ROLLED_BACK");
  assert.equal(moveRecoveryDecision(false, true, "source", "source", "target"), "ROLLBACK_MOVE");
  for (const [source, target] of [[true, true], [false, false]]) assert.equal(moveRecoveryDecision(source, target, "source", "source", "target"), "REVIEW_REQUIRED");
  for (const domain of [null, "target", "third"]) assert.equal(moveRecoveryDecision(false, true, domain, "source", "target"), "REVIEW_REQUIRED");
  assert.equal(moveRecoveryDecision(true, false, "source", "source", "source"), "REVIEW_REQUIRED");
  assert.deepEqual(activeStorageOperationStatuses, ["PENDING", "WRITTEN", "RECOVERING", "REVIEW_REQUIRED"]);
  assert.ok(storageWriteDeadlineMs < storageOperationLeaseMs);
});

test("DMS PUT and MOVE share one absolute signal across all DAV side effects", async () => {
  const signals: Array<AbortSignal | undefined> = [];
  const nextcloud = {
    ensureFolder: async (_mount: string, _path: string, signal?: AbortSignal) => { signals.push(signal); },
    putFile: async (_mount: string, _path: string, _bytes: Buffer, _mime: string, signal?: AbortSignal) => { signals.push(signal); },
    moveBetweenMounts: async (_source: string, _path: string, _target: string, _targetPath: string, signal?: AbortSignal) => { signals.push(signal); },
  } as unknown as NextcloudClient;
  const storage = new DocumentStorage(nextcloud);
  await storage.put("source", ".belge-merkezi/document/version_file.txt", Buffer.from("file"), "text/plain");
  assert.equal(signals.length, 3); assert.ok(signals[0]); assert.ok(signals.every((signal) => signal === signals[0]));
  signals.length = 0;
  const controller = new AbortController();
  await storage.moveDocumentFolder("source", "document", "target", controller.signal);
  assert.deepEqual(signals, [controller.signal, controller.signal]);
});

test("DMS cleanup is idempotent for missing UUID objects but does not hide provider failures", async () => {
  const storage = new DocumentStorage({ delete: async () => { throw new AppError(404, "NEXTCLOUD_404", "missing"); } } as unknown as NextcloudClient);
  await storage.delete("mount", ".belge-merkezi/document/version_file.txt");
  const broken = new DocumentStorage({ delete: async () => { throw new AppError(503, "NEXTCLOUD_UNAVAILABLE", "offline"); } } as unknown as NextcloudClient);
  await assert.rejects(broken.delete("mount", ".belge-merkezi/document/version_file.txt"), (error: unknown) => error instanceof AppError && error.code === "NEXTCLOUD_UNAVAILABLE");
});
