import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { archiveManifestSchema, archivePublicView } from "../../server/dms/archive.js";

test("archive manifests bind unique physical files to document identities and fail closed for legacy/corrupt records", () => {
  const documentId = randomUUID(), versionId = randomUUID();
  const entry = { documentId, versionId, path: `.belge-merkezi/${documentId}/${versionId}_test.txt`, size: "123", sha256: "a".repeat(64) };
  assert.deepEqual(archiveManifestSchema.parse({ version: 1, entries: [entry] }).entries, [entry]);
  assert.deepEqual(archiveManifestSchema.parse({ version: 1, entries: [] }).entries, []);
  for (const value of [null, {}, { version: 0, entries: [] }, { version: 1, entries: [entry, entry] }, { version: 1, entries: [{ ...entry, path: `ordinary/${documentId}/test.txt` }] }, { version: 1, entries: [{ ...entry, documentId: randomUUID() }] }, { version: 1, entries: [{ ...entry, size: "9007199254740992" }] }, { version: 1, entries: [{ ...entry, size: "-1" }] }, { version: 1, entries: [{ ...entry, path: `.belge-merkezi/${documentId}/../test.txt` }] }]) {
    assert.equal(archiveManifestSchema.safeParse(value).success, false);
  }
  for (const size of ["not-a-number", " ", "1.5", "1e9", "01", "9".repeat(100)]) assert.equal(archiveManifestSchema.safeParse({ version: 1, entries: [{ ...entry, size }] }).success, false);
});

test("archive API projections never expose manifest IDs, private paths or checksums", () => {
  assert.deepEqual(archivePublicView({ id: "job", status: "READY", dmsManifest: { privatePath: "hidden" }, sizeBytes: 123n }), { id: "job", status: "READY", sizeBytes: "123", requiresRebuild: false });
  assert.deepEqual(archivePublicView({ id: "job", status: "READY", dmsManifest: null, sizeBytes: null }), { id: "job", status: "READY", sizeBytes: null, requiresRebuild: true });
  assert.equal(archivePublicView({ dmsManifest: null, sizeBytes: null, status: "QUEUED" }).requiresRebuild, false);
});
