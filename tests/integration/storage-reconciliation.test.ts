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
  const cursorKey = `test:${randomUUID().replaceAll("-", "")}`;
  const spaces: SharedSpace[] = [];
  for (let index = 0; index < 12; index++) spaces.push(await prisma.sharedSpace.create({ data: { id: `00000000-0000-4000-8000-${suffix}${String(index).padStart(2, "0")}`,
    name: `Read-only observer fixture ${suffix} ${index}`, ownerId: actor.id, usedBytes: index === 0 ? 12n : 0n, quotaBytes: 1024n ** 3n, provisioningStatus: "ACTIVE", nextcloudMountPoint: `observer-${suffix}-${index}` } }));
  t.after(async () => {
    await prisma.sharedSpace.updateMany({ where: { id: { in: spaces.map((space) => space.id) } }, data: { deletedAt: new Date() } });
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
  const running = observeStorageDrift(client, { cursorKey });
  try {
    for (let attempt = 0; attempt < 100 && first; attempt++) await delay(10);
    assert.equal(first, false, "Observer reached bounded provider read");
    assert.equal((await observeStorageDrift(client, { cursorKey })).busy, true, "Concurrent observer cannot replace its leased run");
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
  assert.equal((await latestStorageObservation({ cursorKey }))!.id, report.runId);
  const evidence = await prisma.storageReconciliationObservation.findFirstOrThrow({ where: { runId: report.runId! } });
  await assert.rejects(prisma.storageReconciliationObservation.update({ where: { id: evidence.id }, data: { missingCount: 0 } }));
  await assert.rejects(prisma.storageReconciliationObservation.delete({ where: { id: evidence.id } }));
  await assert.rejects(prisma.$executeRawUnsafe('TRUNCATE "StorageReconciliationObservation"'));
  await assert.rejects(prisma.$executeRawUnsafe('TRUNCATE "StorageReconciliationRun" CASCADE'));
  await assert.rejects(prisma.storageReconciliationRun.update({ where: { id: report.runId! }, data: { spaceCount: 0 } }));
  const next = await observeStorageDrift(client, { cursorKey });
  assert.ok(next.observations.some((row) => row.spaceId === spaces[10].id) && next.observations.some((row) => row.spaceId === spaces[11].id), "Cursor advances to remaining spaces across the whole tenant set");
  assert.ok(next.observations.length <= 10); assert.ok(calls.length < 150, "Directory and per-run bounds cap provider operations");
});

test("zero-version folder registrations changing during enumeration are incomplete, not final orphan truth", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const actor = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const spaces: SharedSpace[] = [], folders = [randomUUID(), randomUUID()], suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  for (let index = 0; index < 2; index++) spaces.push(await prisma.sharedSpace.create({ data: { id: `00000000-0000-4000-8000-${suffix}${index}0`, name: `Folder registration ${suffix} ${index}`, ownerId: actor.id, quotaBytes: 1024n ** 3n, provisioningStatus: "ACTIVE", nextcloudMountPoint: `observer-folders-${suffix}-${index}` } }));
  await prisma.document.create({ data: { id: folders[1], spaceId: spaces[1].id, title: "Empty registration before removal", number: `EMPTY-R-${suffix}`, type: "Diğer", createdById: actor.id } });
  t.after(async () => { await prisma.sharedSpace.updateMany({ where: { id: { in: spaces.map((space) => space.id) } }, data: { deletedAt: new Date() } }); });
  const changed = new Set<number>();
  const client = new NextcloudClient(config, async (input, init) => {
    assert.equal(init?.method, "PROPFIND");
    const url = new URL(String(input)), parts = decodeURIComponent(url.pathname).split("/"), index = spaces.findIndex((space) => space.nextcloudMountPoint === parts[5]), relative = parts.slice(6).join("/");
    const entry = (href: string, props: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
    const wrap = (rows: string) => new Response(`<d:multistatus xmlns:d="DAV:">${rows}</d:multistatus>`, { status: 207 });
    if (String(init?.body).includes("quota-used-bytes")) return wrap(entry(url.pathname, "<d:quota-used-bytes>0</d:quota-used-bytes><d:quota-available-bytes>1000</d:quota-available-bytes>"));
    if (index < 0) return new Response("", { status: 404 });
    const self = entry(`${url.pathname}/`, "<d:resourcetype><d:collection/></d:resourcetype>");
    if (relative === ".belge-merkezi") return wrap(self + entry(`${url.pathname}/${folders[index]}`, `<d:displayname>${folders[index]}</d:displayname><d:resourcetype><d:collection/></d:resourcetype>`));
    if (!changed.has(index)) {
      changed.add(index);
      if (index === 0) await prisma.document.create({ data: { id: folders[0], spaceId: spaces[0].id, title: "Empty registration created during listing", number: `EMPTY-C-${suffix}`, type: "Diğer", createdById: actor.id } });
      else await prisma.document.update({ where: { id: folders[1] }, data: { deletedAt: new Date() } });
    }
    return wrap(self);
  });
  const result = await observeStorageDrift(client, { cursorKey: `test:${randomUUID().replaceAll("-", "")}` });
  for (const space of spaces) {
    const observation = result.observations.find((row) => row.spaceId === space.id)!;
    assert.equal(observation.status, "INCOMPLETE");
    assert.ok(observation.reasonCodes.includes("FOLDER_REGISTRATION_CHANGED_DURING_OBSERVATION"));
  }
  assert.equal(await prisma.documentVersion.count({ where: { documentId: { in: folders } } }), 0, "Regression specifically covers folders invisible to version-reference fingerprints");
});

test("observer table-lock waits are bounded, abort leaves a recoverable leased run and next tick progresses", async (t) => {
  const config = loadConfig({ ...process.env, NODE_ENV: "test" });
  const actor = await prisma.user.findUniqueOrThrow({ where: { username: process.env.SYSTEM_ADMIN_TEST_USERNAME! } });
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10), folder = randomUUID();
  const space = await prisma.sharedSpace.create({ data: { id: `00000000-0000-4000-8000-${suffix}00`, name: `Bounded lock ${suffix}`, ownerId: actor.id, quotaBytes: 1024n ** 3n, provisioningStatus: "ACTIVE", nextcloudMountPoint: `observer-lock-${suffix}` } });
  t.after(async () => { await prisma.sharedSpace.update({ where: { id: space.id }, data: { deletedAt: new Date() } }); });
  const globalBefore = await prisma.storageReconciliationCursor.findUnique({ where: { id: "GLOBAL" } });
  for (const abort of [false, true]) {
    const cursorKey = `test:${randomUUID().replaceAll("-", "")}`, controller = new AbortController();
    let release!: () => void, acquired!: () => void, acquisitionFailed!: (error: unknown) => void, locked = false, lockTask: Promise<void> | undefined;
    const hold = new Promise<void>((resolve) => { release = resolve; }), lockReady = new Promise<void>((resolve, reject) => { acquired = resolve; acquisitionFailed = reject; });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const client = new NextcloudClient(config, async (input, init) => {
      assert.equal(init?.method, "PROPFIND");
      const url = new URL(String(input)), parts = decodeURIComponent(url.pathname).split("/"), own = parts[5] === space.nextcloudMountPoint, relative = parts.slice(6).join("/");
      const entry = (href: string, props: string) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
      const wrap = (rows: string) => new Response(`<d:multistatus xmlns:d="DAV:">${rows}</d:multistatus>`, { status: 207 });
      if (String(init?.body).includes("quota-used-bytes")) return wrap(entry(url.pathname, "<d:quota-used-bytes>0</d:quota-used-bytes><d:quota-available-bytes>1000</d:quota-available-bytes>"));
      if (!own) return new Response("", { status: 404 });
      const self = entry(`${url.pathname}/`, "<d:resourcetype><d:collection/></d:resourcetype>");
      if (relative === ".belge-merkezi") {
        if (!locked) {
          locked = true;
          lockTask = prisma.$transaction(async (tx) => { await tx.$executeRaw`LOCK TABLE "Document" IN ACCESS EXCLUSIVE MODE`; acquired(); await hold; }, { timeout: 15_000, maxWait: 5000 });
          void lockTask.catch(acquisitionFailed);
          await lockReady;
          timer = setTimeout(() => abort ? controller.abort() : release(), abort ? 50 : 4500);
        }
        return wrap(self + entry(`${url.pathname}/${folder}`, `<d:displayname>${folder}</d:displayname><d:resourcetype><d:collection/></d:resourcetype>`));
      }
      return wrap(self);
    });
    const started = Date.now();
    let runId: string | null = null;
    try {
      if (abort) {
        await assert.rejects(observeStorageDrift(client, { cursorKey, signal: controller.signal }));
        const cursor = await prisma.storageReconciliationCursor.findUniqueOrThrow({ where: { id: cursorKey } }); runId = cursor.lastRunId;
        assert.equal((await prisma.storageReconciliationRun.findUniqueOrThrow({ where: { id: runId! } })).status, "RUNNING", "Abort does not fabricate completed evidence or overwrite the lease");
      } else {
        const result = await observeStorageDrift(client, { cursorKey }); runId = result.runId;
        const observation = result.observations.find((row) => row.spaceId === space.id)!;
        assert.equal(observation.status, "INCOMPLETE", "Registration query blocked on DDL times out instead of declaring a complete orphan inventory");
      }
      assert.ok(Date.now() - started < 9000, "SQL timeout bounds the blocked observer/stop path independently of the 30-second provider deadline");
    } finally { clearTimeout(timer); release(); await lockTask; }
    if (abort) {
      // Accelerate expiration only for this unique synthetic observer scope; never touch GLOBAL/live leases.
      await prisma.storageReconciliationCursor.update({ where: { id: cursorKey }, data: { leaseUntil: new Date(0) } });
      const clean = new NextcloudClient(config, async (input, init) => {
        assert.equal(init?.method, "PROPFIND"); const url = new URL(String(input));
        if (!String(init?.body).includes("quota-used-bytes")) return new Response("", { status: 404 });
        return new Response(`<d:multistatus xmlns:d="DAV:"><d:response><d:href>${url.pathname}</d:href><d:propstat><d:prop><d:quota-used-bytes>0</d:quota-used-bytes><d:quota-available-bytes>1000</d:quota-available-bytes></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`, { status: 207 });
      });
      const next = await observeStorageDrift(clean, { cursorKey }); assert.equal(next.busy, false); assert.notEqual(next.runId, runId);
      const recovered = await prisma.storageReconciliationRun.findUniqueOrThrow({ where: { id: runId! } });
      assert.equal(recovered.status, "INCOMPLETE"); assert.equal(recovered.errorCode, "OBSERVER_LEASE_EXPIRED");
    }
  }
  assert.deepEqual(await prisma.storageReconciliationCursor.findUnique({ where: { id: "GLOBAL" } }), globalBefore, "Test-scoped recovery cannot clear a genuinely live or stale GLOBAL observer lease");
});
