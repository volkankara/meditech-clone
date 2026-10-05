import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import type { SharedSpace } from "@prisma/client";
import { loadConfig } from "../../server/config.js";
import { prisma } from "../../server/lib/prisma.js";
import { NextcloudClient } from "../../server/nextcloud/client.js";
import { observeStorageDrift, latestStorageObservation, storageObservationLimits } from "../../server/services/storage-reconciliation.js";

test("read-only storage observer is fair, bounded, immutable and reports incomplete evidence without repairing domain or files", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const actor = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  const prior = await prisma.storageReconciliationCursor.findUnique({ where: { id: "GLOBAL" } });
  assert.ok(!prior?.leaseUntil || prior.leaseUntil <= new Date(), "Test cannot override a live observer lease");
  const spaces: SharedSpace[] = [];
  for (let index = 0; index < 12; index++) spaces.push(await prisma.sharedSpace.create({ data: { id: `00000000-0000-4000-8000-${suffix}${String(index).padStart(2, "0")}`,
    name: `Read-only observer fixture ${suffix} ${index}`, ownerId: actor.id, usedBytes: index === 0 ? 12n : 0n, quotaBytes: 1024n ** 3n, provisioningStatus: "ACTIVE", nextcloudMountPoint: `observer-${suffix}-${index}` } }));
  await prisma.storageReconciliationCursor.upsert({ where: { id: "GLOBAL" }, create: { id: "GLOBAL" }, update: { cursorSpaceId: null, leaseToken: null, leaseUntil: null } });
  t.after(async () => {
    await prisma.sharedSpace.updateMany({ where: { id: { in: spaces.map((space) => space.id) } }, data: { deletedAt: new Date() } });
    await prisma.storageReconciliationCursor.update({ where: { id: "GLOBAL" }, data: { cursorSpaceId: prior?.cursorSpaceId ?? null, leaseToken: prior?.leaseToken ?? null, leaseUntil: prior?.leaseUntil ?? null, lastRunId: prior?.lastRunId ?? null } });
  });
  const document = await prisma.document.create({ data: { spaceId: spaces[0].id, createdById: actor.id, number: `OBS-${suffix}`, title: "Private observer fixture", type: "Diğer" } });
  const secretFilename = `private-document-${suffix}.txt`;
  const base = { documentId: document.id, createdById: actor.id, filename: secretFilename, mime: "text/plain", sha256: "a".repeat(64), metadata: {} };
  const path = (name: string) => `.belge-merkezi/${document.id}/${name}`;
  const version = await prisma.documentVersion.create({ data: { ...base, sequence: 1, storagePath: path(secretFilename), size: 4n } });
  await prisma.documentVersion.createMany({ data: [{ ...base, sequence: 2, storagePath: path("missing.txt"), size: 4n }, { ...base, sequence: 3, storagePath: path("wrong-size.txt"), size: 5n }, { ...base, sequence: 4, storagePath: version.storagePath, size: 4n }] });
  const rootMissingDoc = await prisma.document.create({ data: { spaceId: spaces[6].id, createdById: actor.id, number: `OBS-M-${suffix}`, title: "Absent root fixture", type: "Diğer" } });
  await prisma.documentVersion.create({ data: { ...base, documentId: rootMissingDoc.id, sequence: 1, storagePath: `.belge-merkezi/${rootMissingDoc.id}/missing.txt`, size: 4n } });
  const pendingDocumentId = randomUUID(), pendingVersionId = randomUUID();
  const pending = await prisma.storageOperation.create({ data: { documentId: pendingDocumentId, versionId: pendingVersionId, storagePath: `.belge-merkezi/${pendingDocumentId}/${pendingVersionId}_pending.txt`, targetSpaceId: spaces[7].id, targetMount: spaces[7].nextcloudMountPoint!, kind: "PUT", bytes: 0n, leaseToken: randomUUID(), leaseExpiresAt: new Date(Date.now() + 120_000) } });
  t.after(async () => { await prisma.storageOperation.update({ where: { id: pending.id }, data: { status: "ROLLED_BACK", completedAt: new Date() } }); });
  const snapshots = { spaces: await prisma.sharedSpace.findMany({ where: { id: { in: spaces.map((space) => space.id) } }, orderBy: { id: "asc" } }), versions: await prisma.documentVersion.findMany({ where: { documentId: document.id }, orderBy: { sequence: "asc" } }), actor: await prisma.user.findUniqueOrThrow({ where: { id: actor.id } }) };
  const calls: string[] = [], quotaReads = new Map<string, number>(), orphan = randomUUID();
  let unblock!: () => void, first = true;
  const blocked = new Promise<void>((resolve) => { unblock = resolve; });
  const xmlEntry = (href: string, props: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const wrap = (rows: string) => `<d:multistatus xmlns:d="DAV:">${rows}</d:multistatus>`;
  const client = new NextcloudClient(config, async (input, init) => {
    assert.equal(init?.method, "PROPFIND", "Observer may not GET contents, PUT, MOVE, DELETE or mutate quotas");
    const url = new URL(String(input)), decoded = decodeURIComponent(url.pathname), mount = decoded.split("/")[5], index = spaces.findIndex((space) => space.nextcloudMountPoint === mount);
    calls.push(decoded);
    const quota = String(init?.body).includes("quota-used-bytes");
    if (first) { first = false; await blocked; }
    if (quota) {
      const count = (quotaReads.get(mount) ?? 0) + 1; quotaReads.set(mount, count);
      const used = index === 2 ? "" : index === 0 ? "17" : index === 5 && count > 1 ? "1" : "0";
      return new Response(wrap(xmlEntry(url.pathname, `<d:quota-used-bytes>${used}</d:quota-used-bytes><d:quota-available-bytes>1000000</d:quota-available-bytes>`)), { status: 207 });
    }
    if (index === 3) return new Response(" ".repeat(storageObservationLimits.responseBytes + 1), { status: 207 });
    const relative = decoded.split("/").slice(6).join("/");
    if (relative === ".belge-merkezi" && ![0, 4, 8, 9].includes(index)) return new Response("", { status: 404 });
    const entries: Array<{ name: string; directory: boolean; size?: number }> = [];
    if (relative === ".belge-merkezi") {
      if (index === 0) entries.push({ name: document.id, directory: true }, { name: orphan, directory: true });
      if (index === 4) for (let count = 0; count < 51; count++) entries.push({ name: `orphan-directory-${count}`, directory: true });
      if (index === 8 || index === 9) entries.push({ name: orphan, directory: true });
    } else if (index === 0 && relative.endsWith(document.id)) entries.push({ name: secretFilename, directory: false, size: 4 }, { name: "wrong-size.txt", directory: false, size: 9 });
    else if (index === 0) entries.push({ name: "orphan.txt", directory: false, size: 4 });
    else if (index === 8) for (let count = 0; count < 1001; count++) entries.push({ name: `huge-${count}.txt`, directory: false, size: 1 });
    else if (index === 9) entries.push({ name: "unknown-nested-folder", directory: true });
    const self = xmlEntry(`${url.pathname}/`, "<d:resourcetype><d:collection/></d:resourcetype>");
    return new Response(wrap(self + entries.map((entry) => xmlEntry(`${url.pathname}/${entry.name}`, `<d:displayname>${entry.name}</d:displayname><d:getcontentlength>${entry.size ?? 0}</d:getcontentlength>${entry.directory ? "<d:resourcetype><d:collection/></d:resourcetype>" : "<d:resourcetype/>"}`)).join("")), { status: 207 });
  });
  const running = observeStorageDrift(client);
  try {
    for (let attempt = 0; attempt < 100 && first; attempt++) await delay(10);
    assert.equal(first, false, "Observer reached bounded provider read");
    assert.equal((await observeStorageDrift(client)).busy, true, "Concurrent observer cannot replace the global leased run");
  } finally { unblock(); }
  const report = await running;
  assert.equal(report.observations.length, 10); assert.equal(report.status, "TRUNCATED");
  const observation = (index: number) => report.observations.find((row) => row.spaceId === spaces[index].id)!;
  assert.equal(observation(0).expectedPhysicalFiles, 3, "Metadata aliases count once, not per logical version");
  assert.equal(observation(0).knownPhysicalFiles, 2); assert.equal(observation(0).missingCount, 1); assert.equal(observation(0).sizeMismatchCount, 1); assert.equal(observation(0).unknownCount, 2); assert.equal(observation(0).driftBytes, 5n);
  assert.equal(observation(1).status, "COMPLETE");
  for (const index of [2, 3, 5, 6, 7, 8, 9]) assert.equal(observation(index).status, "INCOMPLETE", `Fixture ${index} cannot claim complete enumeration`);
  assert.equal(observation(4).status, "TRUNCATED");
  assert.ok(observation(5).reasonCodes.includes("PROVIDER_CHANGED_DURING_OBSERVATION"));
  assert.ok(observation(6).reasonCodes.includes("EXPECTED_DOCUMENT_ROOT_ABSENT")); assert.equal(observation(6).missingCount, 0);
  assert.ok(observation(7).reasonCodes.includes("ACTIVE_OPERATIONS"));
  const serialized = JSON.stringify(report, (_key, value: unknown) => typeof value === "bigint" ? value.toString() : value);
  assert.ok(!serialized.includes(secretFilename) && !serialized.includes(".belge-merkezi") && !serialized.includes(spaces[0].nextcloudMountPoint!));
  for (const row of report.observations) assert.ok((row.samples as unknown[]).length <= 20);
  assert.deepEqual(await prisma.sharedSpace.findMany({ where: { id: { in: spaces.map((space) => space.id) } }, orderBy: { id: "asc" } }), snapshots.spaces);
  assert.deepEqual(await prisma.documentVersion.findMany({ where: { documentId: document.id }, orderBy: { sequence: "asc" } }), snapshots.versions);
  assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: actor.id } }), snapshots.actor);
  assert.equal((await latestStorageObservation())!.id, report.runId);
  const evidence = await prisma.storageReconciliationObservation.findFirstOrThrow({ where: { runId: report.runId! } });
  await assert.rejects(prisma.storageReconciliationObservation.update({ where: { id: evidence.id }, data: { missingCount: 0 } }));
  await assert.rejects(prisma.storageReconciliationObservation.delete({ where: { id: evidence.id } }));
  await assert.rejects(prisma.$executeRawUnsafe('TRUNCATE "StorageReconciliationObservation"'));
  await assert.rejects(prisma.$executeRawUnsafe('TRUNCATE "StorageReconciliationRun" CASCADE'));
  await assert.rejects(prisma.storageReconciliationRun.update({ where: { id: report.runId! }, data: { spaceCount: 0 } }));
  const next = await observeStorageDrift(client);
  assert.ok(next.observations.some((row) => row.spaceId === spaces[10].id) && next.observations.some((row) => row.spaceId === spaces[11].id), "Cursor advances to remaining spaces across the whole tenant set");
  assert.ok(next.observations.length <= 10); assert.ok(calls.length < 150, "Directory and per-run bounds cap provider operations");
});
