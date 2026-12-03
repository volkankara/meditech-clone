import assert from "node:assert/strict";
import test from "node:test";
import type { DavEntry, DavListingBounds } from "../../server/nextcloud/client.js";
import { archiveEntryLimit } from "../../server/dms/archive.js";
import { AppError } from "../../server/lib/errors.js";
import { ArchiveWorker } from "../../server/services/archives.js";

type TraversalProbe = { nextcloud: { listFiles: (mount: string, path: string, signal: AbortSignal, bounds: DavListingBounds) => Promise<DavEntry[]> }; collectEntries: (mount: string, signal: AbortSignal, path?: string, budget?: { count: number }) => Promise<unknown[]> };
const entry = (name: string): DavEntry => ({ href: name, path: name, name, isDirectory: false, size: 1, contentType: null, etag: null, fileId: null, permissions: null, modifiedAt: null });

test("archive traversal forwards bounded XML and remaining global budget without starting a worker", async () => {
  // Probe just the pure traversal method: never call the constructor, DB or worker timers.
  const worker = Object.create(ArchiveWorker.prototype) as TraversalProbe;
  const signal = AbortSignal.timeout(1000), calls: DavListingBounds[] = [];
  worker.nextcloud = { listFiles: async (mount, path, passedSignal, bounds) => { assert.equal(mount, "Team"); assert.equal(path, ""); assert.equal(passedSignal, signal); calls.push(bounds); return [entry("one.txt")]; } };
  await worker.collectEntries("Team", signal);
  await worker.collectEntries("Team", signal, "", { count: archiveEntryLimit - 1 });
  assert.deepEqual(calls, [{ maxEntries: 20_000, maxResponseBytes: 8 * 1024 ** 2 }, { maxEntries: 1, maxResponseBytes: 8 * 1024 ** 2 }]);
  await assert.rejects(worker.collectEntries("Team", signal, "", { count: archiveEntryLimit }), { code: "ARCHIVE_TOO_MANY_FILES" });
  worker.nextcloud = { listFiles: async () => { throw new AppError(502, "NEXTCLOUD_LISTING_INCOMPLETE", "folder response exceeded bounds"); } };
  await assert.rejects(worker.collectEntries("Team", signal), { code: "NEXTCLOUD_LISTING_INCOMPLETE" }, "Traversal never publishes silently truncated folder contents");
});
