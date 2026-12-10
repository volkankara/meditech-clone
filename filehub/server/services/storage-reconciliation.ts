import { createHash, randomUUID } from "node:crypto";
import { Prisma, type SharedSpace, type StorageObservationStatus } from "@prisma/client";
import { AppError } from "../lib/errors.js";
import { normalizeRelativePath } from "../lib/path.js";
import { prisma } from "../lib/prisma.js";
import type { DavEntry, NextcloudClient } from "../nextcloud/client.js";
import { activeStorageOperationStatuses } from "../dms/storage-operations.js";
import { storageCommitFingerprint } from "../dms/storage-commit-receipt.js";

export const storageObservationLimits = { spaces: 10, files: 1000, directories: 50, responseBytes: 1024 * 1024, samples: 20, deadlineMs: 30_000, intervalMs: 300_000 } as const;
const root = ".belge-merkezi";
function observerCursorKey(key = "GLOBAL") {
  if (key !== "GLOBAL" && !/^test:[a-f0-9]{32}$/.test(key)) throw new AppError(400, "OBSERVER_SCOPE_INVALID", "Observer cursor scope is invalid.");
  return key;
}
const pathHash = (path: string) => createHash("sha256").update(path).digest("hex");
type Reference = { storagePath: string; minimum: bigint; maximum: bigint };
type Sample = { kind: string; pathSha256: string; expectedBytes?: string; observedBytes?: string };
const stateOrder: StorageObservationStatus[] = ["COMPLETE", "DRIFT", "INCOMPLETE", "TRUNCATED", "FAILED"];
const worst = (states: StorageObservationStatus[]) => states.reduce((result, state) => stateOrder.indexOf(state) > stateOrder.indexOf(result) ? state : result, "COMPLETE" as StorageObservationStatus);

type CheckedQuery = <T>(query: () => Promise<T>) => Promise<T>;
async function observerTransaction<T>(signal: AbortSignal, work: (tx: Prisma.TransactionClient, check: CheckedQuery) => Promise<T>, isolationLevel: Prisma.TransactionIsolationLevel = Prisma.TransactionIsolationLevel.RepeatableRead): Promise<T> {
  signal.throwIfAborted();
  const check: CheckedQuery = async (query) => { signal.throwIfAborted(); const result = await query(); signal.throwIfAborted(); return result; };
  return prisma.$transaction(async (tx) => {
    await check(() => tx.$executeRaw`SET LOCAL statement_timeout = '4000ms'`);
    const result = await work(tx, check); signal.throwIfAborted(); return result;
  }, { isolationLevel, timeout: 5000, maxWait: 5000 });
}

async function databaseSnapshot(spaceId: string, signal: AbortSignal) {
  return observerTransaction(signal, async (tx, check) => {
    const space = await check(() => tx.sharedSpace.findUniqueOrThrow({ where: { id: spaceId } }));
    // Logical metadata versions sharing a blob count once; soft-deleted references remain protected.
    const refs = await check(() => tx.$queryRaw<Reference[]>(Prisma.sql`SELECT v."storagePath", min(v."size") AS minimum, max(v."size") AS maximum
      FROM "DocumentVersion" v JOIN "Document" d ON d."id" = v."documentId" WHERE d."spaceId" = ${spaceId}::uuid
      GROUP BY v."storagePath" ORDER BY v."storagePath" LIMIT ${storageObservationLimits.files + 1}`));
    const counts = await check(() => tx.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`SELECT count(DISTINCT v."storagePath") AS total
      FROM "DocumentVersion" v JOIN "Document" d ON d."id" = v."documentId" WHERE d."spaceId" = ${spaceId}::uuid`));
    const pending = await check(() => tx.storageOperation.count({ where: { OR: [{ sourceSpaceId: spaceId }, { targetSpaceId: spaceId }], status: { in: [...activeStorageOperationStatuses] } } }));
    const uploads = await check(() => tx.uploadSession.count({ where: { spaceId, status: { in: ["PENDING", "UPLOADING", "PAUSED", "FINALIZING"] } } }));
    const fingerprint = storageCommitFingerprint({ id: space.id, mountHash: pathHash(space.nextcloudMountPoint ?? ""), usedBytes: space.usedBytes.toString(), quotaBytes: space.quotaBytes.toString(), deletedAt: space.deletedAt?.toISOString() ?? null,
      provisioningStatus: space.provisioningStatus, refs: refs.map((row) => ({ pathHash: pathHash(row.storagePath), minimum: row.minimum.toString(), maximum: row.maximum.toString() })), total: counts[0].total.toString(), pending, uploads });
    return { space, refs, expected: Number(counts[0].total), pending: pending + uploads, fingerprint };
  });
}

async function folderRegistrations(spaceId: string, folderIds: string[], signal: AbortSignal) {
  const rows = await observerTransaction(signal, (tx, check) => check(() => tx.document.findMany({ where: { spaceId, id: { in: folderIds } }, orderBy: { id: "asc" }, select: { id: true, deletedAt: true } })));
  return rows.map((row) => ({ id: row.id, deletedAt: row.deletedAt?.toISOString() ?? null }));
}

async function observeSpace(nextcloud: NextcloudClient, selected: SharedSpace, signal: AbortSignal) {
  const reasons = new Set<string>(), samples: Sample[] = [], states: StorageObservationStatus[] = [];
  const add = (kind: string, path: string, expected?: bigint, observed?: number) => {
    if (samples.length < storageObservationLimits.samples) samples.push({ kind, pathSha256: pathHash(path), ...(expected === undefined ? {} : { expectedBytes: expected.toString() }), ...(observed === undefined ? {} : { observedBytes: String(observed) }) });
  };
  let before: Awaited<ReturnType<typeof databaseSnapshot>> | undefined;
  let providerUsedBytes: bigint | null = null, providerAvailableBytes: bigint | null = null;
  let observedPhysicalFiles = 0, knownPhysicalFiles = 0, missingCount = 0, sizeMismatchCount = 0, unknownCount = 0;
  const observed = new Map<string, number>(), completeDirectories = new Set<string>();
  let rootComplete = false;
  let registrationsHash: string | null = null;
  try {
    signal.throwIfAborted(); before = await databaseSnapshot(selected.id, signal);
    if (!before.space.nextcloudMountPoint || before.space.deletedAt || before.space.provisioningStatus !== "ACTIVE") throw new AppError(409, "SPACE_CHANGED", "Storage observation target changed.");
    if (before.pending) { reasons.add("ACTIVE_OPERATIONS"); states.push("INCOMPLETE"); }
    if (before.refs.length > storageObservationLimits.files) { reasons.add("DATABASE_REFERENCE_LIMIT"); states.push("TRUNCATED"); }
    const usage = await nextcloud.getStorageUsage(before.space.nextcloudMountPoint, signal);
    providerUsedBytes = usage.usedBytes; providerAvailableBytes = usage.availableBytes;
    if (usage.availableBytes === null) { reasons.add("PROVIDER_AVAILABLE_UNKNOWN"); states.push("INCOMPLETE"); }
    const boundedList = (directory: string, remaining: number) => nextcloud.listFiles(before!.space.nextcloudMountPoint!, directory, signal, { maxEntries: remaining, maxResponseBytes: storageObservationLimits.responseBytes });
    let directories: DavEntry[];
    try { directories = await boundedList(root, storageObservationLimits.files); rootComplete = true; }
    catch (error) {
      if (error instanceof AppError && error.code === "NEXTCLOUD_404") {
        directories = []; rootComplete = before.expected === 0;
        if (!rootComplete) { reasons.add("EXPECTED_DOCUMENT_ROOT_ABSENT"); states.push("INCOMPLETE"); }
      } else throw error;
    }
    const folderIds = directories.filter((entry) => entry.isDirectory && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(entry.name)).map((entry) => entry.name);
    const registeredBefore = await folderRegistrations(selected.id, folderIds, signal);
    registrationsHash = storageCommitFingerprint(registeredBefore);
    const registeredFolders = new Set(registeredBefore.map((row) => row.id));
    let entries = directories.length, visited = 0;
    for (const directory of directories) {
      signal.throwIfAborted();
      const path = normalizeRelativePath(`${root}/${directory.name}`);
      if (!directory.isDirectory) { observed.set(path, directory.size); observedPhysicalFiles++; unknownCount++; add("UNKNOWN_FILE", path, undefined, directory.size); continue; }
      if (!registeredFolders.has(directory.name.toLowerCase())) { unknownCount++; add("UNKNOWN_OR_ORPHAN_DIRECTORY", path); }
      if (visited >= storageObservationLimits.directories || entries >= storageObservationLimits.files) { reasons.add("ENUMERATION_LIMIT"); states.push("TRUNCATED"); break; }
      visited++;
      let children;
      try { children = await boundedList(path, storageObservationLimits.files - entries); }
      catch (error) { reasons.add(error instanceof AppError ? error.code : "PROVIDER_LISTING_FAILED"); states.push("INCOMPLETE"); continue; }
      entries += children.length; completeDirectories.add(path);
      for (const child of children) {
        const filePath = normalizeRelativePath(`${path}/${child.name}`);
        if (child.isDirectory) { unknownCount++; add("UNKNOWN_DIRECTORY", filePath); reasons.add("UNSCANNED_NESTED_DIRECTORY"); states.push("INCOMPLETE"); }
        else { observed.set(filePath, child.size); observedPhysicalFiles++; }
      }
    }
    const expected = new Map(before.refs.slice(0, storageObservationLimits.files).map((row) => [row.storagePath, row]));
    // A truncated reference page must not mislabel a registered physical file as an orphan.
    const physicalReferences = observed.size ? await observerTransaction(signal, (tx, check) => check(() => tx.$queryRaw<Reference[]>(Prisma.sql`SELECT v."storagePath", min(v."size") AS minimum, max(v."size") AS maximum
        FROM "DocumentVersion" v JOIN "Document" d ON d."id" = v."documentId" WHERE d."spaceId" = ${selected.id}::uuid
        AND v."storagePath" IN (${Prisma.join([...observed.keys()])}) GROUP BY v."storagePath" LIMIT ${storageObservationLimits.files}`))) : [];
    const actualReferences = new Map(physicalReferences.map((row) => [row.storagePath, row]));
    for (const [path, size] of observed) {
      if (path.split("/").length !== 3) continue; // Already reported malformed root-level files.
      const reference = actualReferences.get(path);
      if (!reference) { unknownCount++; add("UNKNOWN_OR_ORPHAN_FILE", path, undefined, size); continue; }
      knownPhysicalFiles++;
      if (reference.minimum !== reference.maximum || reference.minimum !== BigInt(size)) { sizeMismatchCount++; add("SIZE_MISMATCH", path, reference.minimum, size); }
    }
    for (const reference of expected.values()) {
      let normalized: string;
      try { normalized = normalizeRelativePath(reference.storagePath); }
      catch { reasons.add("INVALID_DATABASE_REFERENCE"); states.push("INCOMPLETE"); add("INVALID_REFERENCE", reference.storagePath); continue; }
      const segments = normalized.split("/");
      if (segments.length !== 3 || segments[0] !== root) { reasons.add("INVALID_DATABASE_REFERENCE"); states.push("INCOMPLETE"); add("INVALID_REFERENCE", reference.storagePath); continue; }
      const parent = `${root}/${segments[1]}`, parentExists = directories.some((entry) => entry.isDirectory && `${root}/${entry.name}` === parent);
      if (!observed.has(normalized) && (completeDirectories.has(parent) || (rootComplete && !parentExists))) { missingCount++; add("MISSING_FILE", normalized, reference.minimum); }
    }
    const registeredAfter = await folderRegistrations(selected.id, folderIds, signal);
    if (registrationsHash !== storageCommitFingerprint(registeredAfter)) { reasons.add("FOLDER_REGISTRATION_CHANGED_DURING_OBSERVATION"); states.push("INCOMPLETE"); }
    const after = await databaseSnapshot(selected.id, signal);
    if (before.fingerprint !== after.fingerprint) { reasons.add("DATABASE_CHANGED_DURING_OBSERVATION"); states.push("INCOMPLETE"); }
    const afterUsage = await nextcloud.getStorageUsage(before.space.nextcloudMountPoint, signal);
    if (afterUsage.usedBytes !== providerUsedBytes || afterUsage.availableBytes !== providerAvailableBytes) { reasons.add("PROVIDER_CHANGED_DURING_OBSERVATION"); states.push("INCOMPLETE"); }
  } catch (error) {
    reasons.add(signal.aborted ? "OBSERVATION_ABORTED" : error instanceof AppError ? error.code : "OBSERVATION_FAILED");
    states.push("INCOMPLETE");
  }
  const driftBytes = providerUsedBytes === null ? null : providerUsedBytes - (before?.space.usedBytes ?? selected.usedBytes);
  if (driftBytes !== null && driftBytes !== 0n || missingCount || sizeMismatchCount || unknownCount) states.push("DRIFT");
  const evidence = { spaceId: selected.id, status: worst(states), databaseUsedBytes: (before?.space.usedBytes ?? selected.usedBytes).toString(), providerUsedBytes: providerUsedBytes?.toString() ?? null,
    providerAvailableBytes: providerAvailableBytes?.toString() ?? null, driftBytes: driftBytes?.toString() ?? null, expectedPhysicalFiles: before?.expected ?? 0,
    observedPhysicalFiles, knownPhysicalFiles, missingCount, sizeMismatchCount, unknownCount, reasonCodes: [...reasons].sort(), samples,
    databaseFingerprint: storageCommitFingerprint({ snapshot: before?.fingerprint ?? null, spaceId: selected.id, registrationsHash }) };
  return { ...evidence, databaseUsedBytes: BigInt(evidence.databaseUsedBytes), providerUsedBytes, providerAvailableBytes, driftBytes, evidenceSha256: storageCommitFingerprint(evidence), samples: samples as Prisma.InputJsonValue };
}

/** Observer writes only its own evidence and cursor; never repairs counters or mutates provider storage. */
export async function observeStorageDrift(nextcloud: NextcloudClient, options: { signal?: AbortSignal; cursorKey?: string } = {}) {
  const cursorKey = observerCursorKey(options.cursorKey);
  const signal = AbortSignal.any([options.signal ?? new AbortController().signal, AbortSignal.timeout(storageObservationLimits.deadlineMs)]);
  await observerTransaction(signal, (tx, check) => check(() => tx.storageReconciliationCursor.upsert({ where: { id: cursorKey }, create: { id: cursorKey }, update: {} })), Prisma.TransactionIsolationLevel.ReadCommitted);
  const claim = await observerTransaction(signal, async (tx, check) => {
    const rows = await check(() => tx.$queryRaw<Array<{ cursorSpaceId: string | null; leaseUntil: Date | null; lastRunId: string | null }>>`SELECT * FROM "StorageReconciliationCursor" WHERE "id" = ${cursorKey} FOR UPDATE`);
    const cursor = rows[0], now = new Date();
    if (cursor.leaseUntil && cursor.leaseUntil > now) return null;
    if (cursor.lastRunId) await check(() => tx.storageReconciliationRun.updateMany({ where: { id: cursor.lastRunId!, status: "RUNNING" }, data: { status: "INCOMPLETE", completedAt: now, errorCode: "OBSERVER_LEASE_EXPIRED" } }));
    const active = { deletedAt: null, provisioningStatus: "ACTIVE" as const, nextcloudMountPoint: { not: null } };
    const spaces = await check(() => tx.sharedSpace.findMany({ where: { ...active, ...(cursor.cursorSpaceId ? { id: { gt: cursor.cursorSpaceId } } : {}) }, orderBy: { id: "asc" }, take: storageObservationLimits.spaces }));
    if (cursor.cursorSpaceId && spaces.length < storageObservationLimits.spaces) spaces.push(...await check(() => tx.sharedSpace.findMany({ where: { ...active, id: { lte: cursor.cursorSpaceId! } }, orderBy: { id: "asc" }, take: storageObservationLimits.spaces - spaces.length })));
    const run = await check(() => tx.storageReconciliationRun.create({ data: { cursorBefore: cursor.cursorSpaceId, spaceCount: spaces.length } }));
    const token = randomUUID();
    await check(() => tx.storageReconciliationCursor.update({ where: { id: cursorKey }, data: { leaseToken: token, leaseUntil: new Date(Date.now() + 90_000), lastRunId: run.id } }));
    return { run, token, spaces };
  }, Prisma.TransactionIsolationLevel.ReadCommitted);
  if (!claim) return { busy: true as const, runId: null, status: "INCOMPLETE" as const, observations: [] };
  const observations: Awaited<ReturnType<typeof observeSpace>>[] = [];
  for (const space of claim.spaces) observations.push(await observeSpace(nextcloud, space, signal));
  const status = worst(observations.map((row) => row.status));
  const cursorAfter = claim.spaces.at(-1)?.id ?? claim.run.cursorBefore;
  await observerTransaction(signal, async (tx, check) => {
    const rows = await check(() => tx.$queryRaw<Array<{ leaseToken: string | null; leaseUntil: Date | null }>>`SELECT "leaseToken", "leaseUntil" FROM "StorageReconciliationCursor" WHERE "id" = ${cursorKey} FOR UPDATE`);
    if (rows[0]?.leaseToken !== claim.token || !rows[0].leaseUntil || rows[0].leaseUntil <= new Date()) throw new AppError(409, "OBSERVER_LEASE_LOST", "Observer result cannot replace a newer run.");
    for (const observation of observations) await check(() => tx.storageReconciliationObservation.create({ data: { ...observation, runId: claim.run.id } }));
    await check(() => tx.storageReconciliationRun.update({ where: { id: claim.run.id }, data: { status, cursorAfter, completedAt: new Date() } }));
    await check(() => tx.storageReconciliationCursor.update({ where: { id: cursorKey }, data: { cursorSpaceId: cursorAfter, leaseToken: null, leaseUntil: null } }));
  }, Prisma.TransactionIsolationLevel.ReadCommitted);
  return { busy: false as const, runId: claim.run.id, status, cursorAfter, observations };
}

export async function latestStorageObservation(options: { signal?: AbortSignal; cursorKey?: string } = {}) {
  const cursorKey = observerCursorKey(options.cursorKey), signal = options.signal ?? AbortSignal.timeout(storageObservationLimits.deadlineMs);
  return observerTransaction(signal, async (tx, check) => {
    const cursor = await check(() => tx.storageReconciliationCursor.findUnique({ where: { id: cursorKey }, select: { lastRunId: true } }));
    return cursor?.lastRunId ? check(() => tx.storageReconciliationRun.findUnique({ where: { id: cursor.lastRunId! }, include: { observations: { orderBy: { spaceId: "asc" } } } })) : null;
  });
}
