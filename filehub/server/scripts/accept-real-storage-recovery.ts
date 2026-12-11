import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { basename } from "node:path";
import { XMLParser, XMLValidator } from "fast-xml-parser";

const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const hasControls = (value: string) => [...value].some((character) => character.charCodeAt(0) < 32);
// DAV href encoders may vary percent-hex case; ASCII filename case remains significant.
const canonicalDavPath = (path: string) => path.replace(/%[0-9a-f]{2}/gi, (triplet) => triplet.toUpperCase()).replace(/\/$/, "");
let acceptancePhase = "arguments";
function fail(code: string): never { throw new Error(code); }
export function safeAcceptanceError(error: unknown): { name?: string; code?: string; guard?: string } {
  const name = error instanceof Error ? error.name : undefined;
  const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
  const message = error instanceof Error ? error.message : undefined;
  return { ...(name && /^[A-Za-z][A-Za-z0-9]{0,79}$/.test(name) ? { name } : {}), ...(code && /^[A-Z0-9_]{1,80}$/.test(code) ? { code } : {}), ...(message && /^[A-Z][A-Z0-9_]{2,79}$/.test(message) ? { guard: message } : {}) };
}
export type AcceptanceOptions = { mount: string; secondMount?: string; fixture: string; schema: string; allowEmptyFixtureDirectoryCleanup?: boolean };
export function acceptancePayload(fixture: string): Buffer {
  if (!new RegExp(`^FileHub-Acceptance-${uuid}$`).test(fixture)) fail("ISOLATED_FIXTURE_REQUIRED");
  // Reconstructible without private in-memory randomness after a process crash.
  return Buffer.from(`FileHub isolated real storage acceptance ${fixture}\n`);
}

/** No Prisma/config import, network request or credential-bearing error precedes this guard. */
export function acceptanceOptions(args: string[], databaseUrl: string | undefined): AcceptanceOptions {
  const values = new Map<string, string>();
  for (const arg of args) {
    if (arg === "--allow-service-fixtures") { if (values.has("allow")) fail("DUPLICATE_ARGUMENT"); values.set("allow", "true"); continue; }
    if (arg === "--allow-empty-fixture-directory-cleanup") { if (values.has("empty-cleanup")) fail("DUPLICATE_ARGUMENT"); values.set("empty-cleanup", "true"); continue; }
    const match = /^--(mount|second-mount|fixture|isolated-schema)=(.+)$/.exec(arg);
    if (!match || values.has(match[1])) fail("INVALID_ARGUMENT");
    values.set(match[1], match[2]);
  }
  const mount = values.get("mount") ?? "", secondMount = values.get("second-mount"), fixture = values.get("fixture") ?? "", schema = values.get("isolated-schema") ?? "";
  const validMount = (name: string) => name.length <= 160 && name === name.normalize("NFC") && name.trim() === name && !/[\\/%?#]/.test(name) && !hasControls(name) && name !== "." && name !== "..";
  if (values.get("allow") !== "true" || !mount || !validMount(mount) || (secondMount !== undefined && (!validMount(secondMount) || secondMount === mount))) fail("FIXTURE_SCOPE_REQUIRED");
  if (!new RegExp(`^FileHub-Acceptance-${uuid}$`).test(fixture) || !/^acceptance_[a-f0-9]{32}$/.test(schema)) fail("ISOLATED_FIXTURE_REQUIRED");
  let db: URL; try { db = new URL(databaseUrl ?? ""); } catch { return fail("ISOLATED_DATABASE_REQUIRED"); }
  if (!new Set(["postgres:", "postgresql:"]).has(db.protocol) || db.hostname !== "127.0.0.1" || db.port !== "55433" || db.pathname !== `/filehub_acceptance_${schema.slice("acceptance_".length)}` || db.hash || db.searchParams.getAll("schema").length !== 1 || db.searchParams.get("schema") !== schema || [...db.searchParams.keys()].some((key) => !new Set(["schema", "connection_limit", "connect_timeout", "pool_timeout"]).has(key))) fail("ISOLATED_DATABASE_REQUIRED");
  return { mount, ...(secondMount ? { secondMount } : {}), fixture, schema, ...(values.has("empty-cleanup") ? { allowEmptyFixtureDirectoryCleanup: true } : {}) };
}

type ObjectProof = { bytes: number; sha256: string };
type DavSelf = { etag: string; bytes: number; directory: boolean };
const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: false, parseTagValue: false });
const array = <T>(value: T | T[] | undefined): T[] => value === undefined ? [] : Array.isArray(value) ? value : [value];

/** Fail-closed capability wrapper: credentials remain in the caller's request headers. */
export class FixtureProviderGuard {
  readonly directories = new Set<string>();
  readonly objects = new Map<string, ObjectProof>();
  readonly protectedObjects = new Set<string>();
  readonly requests: Record<string, number> = {};
  private readonly seenDirectories = new Set<string>();
  private readonly roots: string[];
  private readonly origin: string;
  private readonly allowEmptyDirectoryCleanup: boolean;
  emptyDirectoryFallbacks = 0;
  private readonly signal = AbortSignal.timeout(180_000);
  cleanup = false;

  constructor(baseUrl: string, serviceUser: string, options: AcceptanceOptions, private readonly upstream: typeof fetch = fetch) {
    const base = new URL(baseUrl);
    if (!new Set(["https:", "http:"]).has(base.protocol) || base.username || base.password || base.search || base.hash) fail("PROVIDER_ORIGIN_INVALID");
    this.origin = base.origin;
    this.allowEmptyDirectoryCleanup = options.allowEmptyFixtureDirectoryCleanup === true;
    const dav = `${base.pathname.replace(/\/$/, "")}/remote.php/dav/groupfolders/${encodeURIComponent(serviceUser)}`;
    this.roots = [options.mount, ...(options.secondMount ? [options.secondMount] : [])].map((mount) => canonicalDavPath(`${dav}/${encodeURIComponent(mount)}/${options.fixture}`));
  }

  path(mountIndex: number, relative = ""): string { return `${this.roots[mountIndex]}${relative ? `/${relative.split("/").map(encodeURIComponent).join("/")}` : ""}`; }
  register(path: string, bytes: Buffer): void { const canonical = this.assertPath(new URL(path, this.origin)); if (this.objects.has(canonical)) fail("OBJECT_ALREADY_REGISTERED"); this.objects.set(canonical, { bytes: bytes.length, sha256: sha(bytes) }); }
  private assertPath(url: URL): string {
    const path = canonicalDavPath(url.pathname);
    if (url.origin !== this.origin || url.username || url.password || url.search || url.hash || !this.roots.some((root) => path === root || path.startsWith(`${root}/`))) fail("PROVIDER_SCOPE_DENIED");
    if (/%2f|%5c/i.test(url.pathname)) fail("PROVIDER_SCOPE_DENIED");
    let decoded: string; try { decoded = decodeURIComponent(url.pathname); } catch { return fail("PROVIDER_SCOPE_DENIED"); }
    if (decoded.split("/").some((segment) => segment === "." || segment === ".." || segment.includes("\\") || hasControls(segment))) fail("PROVIDER_SCOPE_DENIED");
    return path;
  }
  private async raw(url: URL, init: RequestInit): Promise<Response> {
    this.assertPath(url);
    return this.upstream(url, { ...init, redirect: "error", signal: AbortSignal.any([this.signal, ...(init.signal ? [init.signal] : [])]) });
  }
  private async text(response: Response): Promise<string> {
    if (!response.body) fail("DAV_BODY_ABSENT");
    const reader = response.body!.getReader(), chunks: Uint8Array[] = []; let length = 0;
    try { while (true) { const chunk = await reader.read(); if (chunk.done) break; length += chunk.value.length; if (length > 64 * 1024) fail("DAV_RESPONSE_LIMIT"); chunks.push(chunk.value); } }
    finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    const value = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    if (/<!DOCTYPE|<!ENTITY/i.test(value) || XMLValidator.validate(value) !== true) fail("DAV_XML_INVALID");
    return value;
  }
  private async stat(url: URL, headers: Headers): Promise<DavSelf | null> {
    const response = await this.raw(url, { method: "PROPFIND", headers: new Headers([...headers, ["Depth", "0"], ["Content-Type", "application/xml"]]), body: '<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>' });
    if (response.status === 404) { await response.body?.cancel(); return null; }
    if (response.status !== 207) fail("DAV_STAT_FAILED");
    const parsed = parser.parse(await this.text(response));
    const rows = array<Record<string, unknown>>(parsed.multistatus?.response);
    if (rows.length !== 1 || typeof rows[0].href !== "string" || this.assertPath(new URL(rows[0].href as string, url)) !== this.assertPath(url)) fail("DAV_SELF_INVALID");
    const propstat = array(rows[0].propstat as Record<string, unknown> | Record<string, unknown>[] | undefined).find((part) => /^HTTP\/\d(?:\.\d)? 200(?: |$)/.test(String(part.status)));
    const prop = propstat?.prop as Record<string, unknown> | undefined, etag = String(prop?.getetag ?? "");
    if (!/^"[^"\r\n]+"$/.test(etag)) fail("STRONG_ETAG_REQUIRED");
    const directory = typeof prop?.resourcetype === "object" && prop.resourcetype !== null && "collection" in prop.resourcetype;
    const size = String(prop?.getcontentlength ?? (directory ? "0" : ""));
    if (!/^\d+$/.test(size) || !Number.isSafeInteger(Number(size))) fail("DAV_SIZE_INVALID");
    return { etag, directory, bytes: Number(size) };
  }
  async verify(path: string, headers: Headers): Promise<(DavSelf & { content: Buffer }) | null> {
    const url = new URL(path, this.origin), proof = this.objects.get(this.assertPath(url)); if (!proof) fail("UNOWNED_OBJECT_READ");
    const stat = await this.stat(url, headers); if (!stat) return null;
    if (stat.directory || stat.bytes !== proof!.bytes) fail("OBJECT_SIZE_CHANGED");
    // Nextcloud can negotiate a GET representation with a different HTTP ETag than DAV.
    // Bind the bounded, exact content proof between two fresh canonical DAV snapshots instead.
    const getHeaders = new Headers(headers); getHeaders.delete("If-Match"); getHeaders.delete("If-None-Match");
    const response = await this.raw(url, { method: "GET", headers: getHeaders });
    if (response.status !== 200 || !response.body) fail("OBJECT_GET_FAILED");
    const reader = response.body!.getReader(), hash = createHash("sha256"), chunks: Uint8Array[] = []; let bytes = 0;
    try { while (true) { const chunk = await reader.read(); if (chunk.done) break; bytes += chunk.value.length; if (bytes > proof!.bytes) fail("OBJECT_SIZE_CHANGED"); hash.update(chunk.value); chunks.push(chunk.value); } }
    finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    if (bytes !== proof!.bytes || hash.digest("hex") !== proof!.sha256) fail("OBJECT_HASH_CHANGED");
    const after = await this.stat(url, headers);
    if (!after || after.directory || after.bytes !== stat.bytes || after.etag !== stat.etag) fail("OBJECT_DAV_CHANGED_DURING_READ");
    return { ...after, content: Buffer.concat(chunks) };
  }

  private async emptyDirectoryProof(url: URL, headers: Headers, expectedTag?: string): Promise<DavSelf> {
    const path = this.assertPath(url);
    if (!this.cleanup || !this.directories.has(path)) fail("UNOWNED_DIRECTORY_DELETE");
    const before = await this.stat(url, headers);
    if (!before?.directory || expectedTag !== undefined && before.etag !== expectedTag) fail("OWNED_DIRECTORY_CHANGED");
    const listing = await this.raw(url, { method: "PROPFIND", headers: new Headers([...headers, ["Depth", "1"]]), body: '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>' });
    if (listing.status !== 207) fail("DIRECTORY_NOT_EMPTY");
    const children = array<Record<string, unknown>>(parser.parse(await this.text(listing)).multistatus?.response);
    if (children.length !== 1 || typeof children[0].href !== "string" || this.assertPath(new URL(children[0].href, url)) !== path) fail("DIRECTORY_NOT_EMPTY");
    const after = await this.stat(url, headers);
    if (!after?.directory || after.etag !== before.etag || after.bytes !== before.bytes) fail("OWNED_DIRECTORY_CHANGED");
    return after;
  }

  readonly fetch: typeof fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input)), path = this.assertPath(url), method = (init.method ?? "GET").toUpperCase(), headers = new Headers(init.headers);
    this.requests[method] = (this.requests[method] ?? 0) + 1;
    if (method === "MKCOL") {
      // A previous actual 201 is the only capability allowing an idempotent ensureFolder.
      if (this.directories.has(path)) return new Response(null, { status: 201 });
      const parent = path.slice(0, path.lastIndexOf("/"));
      if (!this.roots.includes(path) && !this.directories.has(parent)) fail("UNOWNED_DIRECTORY_PARENT");
      const response = await this.raw(url, { ...init, headers });
      if (response.status !== 201) { await response.body?.cancel(); fail("FIXTURE_DIRECTORY_NOT_NEW"); }
      this.directories.add(path); this.seenDirectories.add(path); return response;
    }
    if (method === "PROPFIND") {
      if (!this.seenDirectories.has(path) || !new Set(["0", "1"]).has(headers.get("Depth") ?? "")) fail("UNOWNED_DIRECTORY_READ");
      const response = await this.raw(url, { ...init, headers });
      if (response.status === 207) return new Response(await this.text(response), { status: 207, headers: response.headers });
      return response;
    }
    if (method === "PUT") {
      if (!this.objects.has(path) || !this.directories.has(path.slice(0, path.lastIndexOf("/")))) fail("UNOWNED_OBJECT_WRITE");
      headers.set("If-None-Match", "*");
      const response = await this.raw(url, { ...init, headers });
      if (response.status !== 201) { await response.body?.cancel(); fail("FIXTURE_OBJECT_NOT_NEW"); } return response;
    }
    if (method === "GET") {
      const stat = await this.verify(path, headers); if (!stat) return new Response(null, { status: 404 });
      return new Response(new Uint8Array(stat.content), { status: 200, headers: { ETag: stat.etag, "Content-Length": String(stat.bytes) } });
    }
    if (method === "DELETE") {
      if (this.protectedObjects.has(path) && !this.cleanup) fail("REFERENCED_FIXTURE_DELETE_DENIED");
      if (this.objects.has(path)) {
        const stat = await this.verify(path, headers); if (!stat) return new Response(null, { status: 404 });
        headers.set("If-Match", stat.etag);
      } else {
        const stat = await this.emptyDirectoryProof(url, headers); headers.set("If-Match", stat.etag);
      }
      let response = await this.raw(url, { ...init, headers });
      if (response.status === 412 && this.allowEmptyDirectoryCleanup && !this.objects.has(path) && this.directories.has(path) && this.cleanup) {
        await response.body?.cancel();
        // Stock Sabre checks specific If-Match ETags only for IFile, not ICollection.
        // Explicit test-fixture consent allows this non-atomic directory-only fallback;
        // files and production adapters NEVER receive an unconditioned DELETE fallback.
        const freshHeaders = new Headers(headers); freshHeaders.delete("If-Match");
        await this.emptyDirectoryProof(url, freshHeaders, headers.get("If-Match")!);
        response = await this.raw(url, { ...init, headers: freshHeaders }); this.emptyDirectoryFallbacks++;
      }
      if (!new Set([204, 404]).has(response.status)) { await response.body?.cancel(); fail("CONDITIONAL_DELETE_FAILED"); }
      if (this.directories.has(path)) this.directories.delete(path); return response;
    }
    if (method === "MOVE") {
      const destination = new URL(headers.get("Destination") ?? ""), target = this.assertPath(destination);
      if (!this.directories.has(path) || this.directories.has(target) || !this.directories.has(target.slice(0, target.lastIndexOf("/"))) || headers.get("Overwrite") !== "F") fail("MOVE_SCOPE_INVALID");
      const listing = await this.raw(url, { method: "PROPFIND", headers: new Headers([...headers, ["Depth", "1"]]), body: '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>' });
      if (listing.status !== 207) fail("MOVE_MANIFEST_UNPROVEN");
      const entries = array<Record<string, unknown>>(parser.parse(await this.text(listing)).multistatus?.response), expected = [...this.objects.keys()].filter((object) => object.startsWith(`${path}/`));
      const entryPaths = entries.map((entry) => typeof entry.href === "string" ? this.assertPath(new URL(entry.href, url)) : fail("MOVE_MANIFEST_UNPROVEN"));
      if (entryPaths.length !== expected.length + 1 || new Set(entryPaths).size !== entryPaths.length || !entryPaths.includes(path) || expected.some((object) => !entryPaths.includes(object))) fail("MOVE_MANIFEST_UNPROVEN");
      for (const object of this.objects.keys()) if (object.startsWith(`${path}/`)) await this.verify(object, headers);
      const response = await this.raw(url, { ...init, headers }); if (response.status !== 201) { await response.body?.cancel(); fail("MOVE_NOT_CONFIRMED"); }
      for (const [object, proof] of [...this.objects]) if (object.startsWith(`${path}/`)) {
        const moved = target + object.slice(path.length); this.objects.delete(object); this.objects.set(moved, proof);
        if (this.protectedObjects.delete(object)) this.protectedObjects.add(moved);
      }
      this.directories.delete(path); this.directories.add(target); this.seenDirectories.add(target); return response;
    }
    return fail("PROVIDER_METHOD_DENIED");
  };
}

export async function runRealStorageAcceptance(args = process.argv.slice(2)): Promise<void> {
  acceptancePhase = "arguments";
  const options = acceptanceOptions(args, process.env.DATABASE_URL);
  acceptancePhase = "production-config";
  const { loadConfig } = await import("../config.js");
  const config = loadConfig({ ...process.env, NODE_ENV: "production", DMS_MALWARE_SCANNER_MODE: "clamav" });
  acceptancePhase = "isolated-client";
  // Existing application services share this isolated client, with raw Prisma error logging disabled.
  const { PrismaClient } = await import("@prisma/client");
  if (globalThis.fileHubPrisma) fail("EXISTING_PRISMA_CLIENT_DENIED");
  globalThis.fileHubPrisma = new PrismaClient({ log: [] });
  const [{ prisma }, { NextcloudClient }, { DocumentStorage, documentStoragePath }, journal, recovery, { observeStorageDrift }, { MalwareScanner }] = await Promise.all([
    import("../lib/prisma.js"), import("../nextcloud/client.js"), import("../dms/storage.js"), import("../services/storage-operations.js"), import("../services/storage-recovery.js"), import("../services/storage-reconciliation.js"), import("../dms/malware.js"),
  ]);
  const guard = new FixtureProviderGuard(config.NEXTCLOUD_URL, config.NEXTCLOUD_SERVICE_USER, options), nextcloud = new NextcloudClient(config, guard.fetch), storage = new DocumentStorage(nextcloud);
  const headers = new Headers({ Authorization: `Basic ${Buffer.from(`${config.NEXTCLOUD_SERVICE_USER}:${config.NEXTCLOUD_SERVICE_PASSWORD}`).toString("base64")}` });
  const mounts = [options.mount, ...(options.secondMount ? [options.secondMount] : [])].map((mount) => `${mount}/${options.fixture}`);
  acceptancePhase = "actual-scanner";
  const bytes = acceptancePayload(options.fixture), scan = await new MalwareScanner(config).assertClean(bytes);
  assert.equal(scan.engine, "clamav-clamd");
  let result: Record<string, unknown> | undefined;
  let primaryFailed = false;
  let cleanupFailed = false;
  try {
    acceptancePhase = "fresh-database-guard";
    const schema = await prisma.$queryRaw<Array<{ schema: string }>>`SELECT current_schema() AS schema`;
    assert.equal(schema[0]?.schema, options.schema, "Database search path must be the explicitly isolated schema");
    const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`SELECT table_name FROM information_schema.tables WHERE table_schema = ${options.schema} AND table_type = 'BASE TABLE'`;
    assert.ok(tables.some((row) => row.table_name === "StorageReconciliationObservation") && tables.some((row) => row.table_name === "StorageCommitReceipt"), "Current migrations must be applied before acceptance");
    // Fresh migrations seed only these catalog tables, including the November form schemas.
    // No user, document, space or journal is adopted.
    const migrationCatalogCounts = new Map<string, bigint>([["AccessRole", 4n], ["AccessRolePermission", 61n], ["WorkflowDefinition", 3n], ["WorkflowStep", 6n], ["DocumentTypeDefinition", 12n], ["DocumentTypeSchema", 16n], ["DocumentCodeDefinition", 1n], ["DocumentCodeSchema", 1n]]);
    // All interpolated SQL identifiers originate in the catalog and are independently constrained.
    for (const { table_name: table } of tables) {
      if (table === "_prisma_migrations") continue;
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(table)) fail("UNEXPECTED_DATABASE_TABLE");
      const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(`SELECT count(*) AS count FROM "${options.schema}"."${table}"`);
      assert.equal(rows[0].count, migrationCatalogCounts.get(table) ?? 0n, "Acceptance database must contain only fresh migration catalog rows, never existing application data");
    }
    const actor = await prisma.user.create({ data: { username: `acceptance.${randomUUID().replaceAll("-", "")}`, displayName: "Isolated provider acceptance", passwordHash: "disabled-no-login", quotaBytes: 1024n ** 2n, role: "SYSTEM_ADMIN" } });
    acceptancePhase = "new-fixture-directories";
    for (let index = 0; index < mounts.length; index++) {
      await nextcloud.createFolder([options.mount, options.secondMount!][index], options.fixture);
      await nextcloud.ensureFolder(mounts[index], ".belge-merkezi");
    }
    const source = await prisma.sharedSpace.create({ data: { name: options.fixture, ownerId: actor.id, quotaBytes: 1024n ** 2n, nextcloudMountPoint: mounts[0], provisioningStatus: "ACTIVE" } });
    const prepare = async () => {
      const documentId = randomUUID(), versionId = randomUUID(), path = documentStoragePath(documentId, versionId, "proof.txt");
      const operation = await journal.beginStorageOperation({ kind: "PUT", actorId: actor.id, documentId, versionId, storagePath: path, targetSpaceId: source.id, targetMount: mounts[0], bytes: BigInt(bytes.length) });
      guard.register(guard.path(0, path), bytes); await storage.put(mounts[0], path, bytes, "text/plain");
      assert.ok(await guard.verify(guard.path(0, path), headers)); await journal.markStorageWritten(operation);
      return operation;
    };
    const domainCommit = async (operation: Awaited<ReturnType<typeof prepare>>, rollback: boolean) => prisma.$transaction(async (tx) => {
      await journal.assertStorageOperationLease(tx, operation);
      await tx.document.create({ data: { id: operation.documentId, spaceId: source.id, number: operation.documentId, title: "Synthetic provider proof", type: "Diğer", createdById: actor.id } });
      await tx.documentVersion.create({ data: { id: operation.versionId!, documentId: operation.documentId, sequence: 1, filename: "proof.txt", storagePath: operation.storagePath!, mime: "text/plain", size: BigInt(bytes.length), sha256: sha(bytes), metadata: {}, createdById: actor.id, malwareScan: "CLEAN", scanEngine: scan.engine, scannedAt: new Date(), processing: "READY" } });
      await tx.document.update({ where: { id: operation.documentId }, data: { currentVersionId: operation.versionId } });
      await tx.sharedSpace.update({ where: { id: source.id }, data: { usedBytes: { increment: BigInt(bytes.length) } } });
      await journal.completeStorageOperation(tx, operation);
      if (rollback) fail("ACCEPTANCE_DOMAIN_ROLLBACK");
    });
    const expire = (id: string) => prisma.storageOperation.update({ where: { id }, data: { leaseExpiresAt: new Date(0), nextAttemptAt: new Date(0) } });
    acceptancePhase = "real-put-domain-rollback";
    const failed = await prepare();
    assert.equal(await journal.reservedStorageBytes(prisma, source.id), BigInt(bytes.length));
    await assert.rejects(domainCommit(failed, true), /ACCEPTANCE_DOMAIN_ROLLBACK/);
    assert.equal(await prisma.document.findUnique({ where: { id: failed.documentId } }), null);
    assert.equal(await prisma.storageCommitReceipt.findUnique({ where: { operationId: failed.id } }), null);
    assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, 0n);
    await journal.requestStorageRecovery(failed, new Error("Synthetic rollback after actual provider PUT")); await expire(failed.id);
    acceptancePhase = "scoped-compensation-and-idempotency";
    assert.equal((await recovery.recoverStorageOperations(storage, { operationId: failed.id })).recovered, 1);
    assert.equal(await guard.verify(guard.path(0, failed.storagePath!), headers), null);
    assert.equal((await prisma.storageOperation.findUniqueOrThrow({ where: { id: failed.id } })).status, "ROLLED_BACK");
    await expire(failed.id); assert.equal((await recovery.recoverStorageOperations(storage, { operationId: failed.id })).failed, 0);
    assert.equal(await journal.reservedStorageBytes(prisma, source.id), 0n);
    // Empty failed-document folder is explicitly owned and removed without recursive deletion.
    guard.cleanup = true; await nextcloud.delete(mounts[0], `.belge-merkezi/${failed.documentId}`); guard.cleanup = false;
    acceptancePhase = "real-put-atomic-commit-and-lost-reply";
    const committed = await prepare(); await domainCommit(committed, false);
    guard.protectedObjects.add(guard.path(0, committed.storagePath!));
    const committedReceipt = await prisma.storageCommitReceipt.findUniqueOrThrow({ where: { operationId: committed.id } });
    await journal.requestStorageRecovery(committed, new Error("Synthetic lost SQL reply after real provider PUT")); await expire(committed.id);
    assert.deepEqual(await recovery.recoverStorageOperations(storage, { operationId: committed.id }), { recovered: 0, reviewRequired: 0, failed: 0, swept: 0 });
    assert.equal((await prisma.storageCommitReceipt.findUniqueOrThrow({ where: { operationId: committed.id } })).sha256, committedReceipt.sha256);
    assert.ok(await guard.verify(guard.path(0, committed.storagePath!), headers));
    assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, BigInt(bytes.length));
    assert.equal(await journal.reservedStorageBytes(prisma, source.id), 0n);
    // Metadata history can share one physical blob; observation and MOVE admission count it once.
    await prisma.documentVersion.create({ data: { documentId: committed.documentId, sequence: 2, filename: "proof.txt", storagePath: committed.storagePath!, mime: "text/plain", size: BigInt(bytes.length), sha256: sha(bytes), metadata: { syntheticMetadataOnlyRevision: true }, createdById: actor.id, malwareScan: "CLEAN", scanEngine: scan.engine, scannedAt: new Date(), processing: "READY" } });
    acceptancePhase = "real-provider-bounded-observer";
    const observation = await observeStorageDrift(nextcloud, { cursorKey: `test:${randomUUID().replaceAll("-", "")}` });
    assert.equal(observation.observations.length, 1);
    const proof = observation.observations[0];
    assert.equal(proof.expectedPhysicalFiles, 1); assert.equal(proof.observedPhysicalFiles, 1); assert.equal(proof.knownPhysicalFiles, 1); assert.equal(proof.missingCount, 0); assert.equal(proof.sizeMismatchCount, 0); assert.equal(proof.unknownCount, 0);
    assert.match(proof.evidenceSha256, /^[a-f0-9]{64}$/); assert.match(proof.databaseFingerprint, /^[a-f0-9]{64}$/);
    assert.ok(proof.reasonCodes.every((reason) => reason === "PROVIDER_AVAILABLE_UNKNOWN"), "No enumeration, database or concurrent-provider failure may be accepted");
    assert.ok(["COMPLETE", "DRIFT"].includes(observation.status) || observation.status === "INCOMPLETE" && proof.providerAvailableBytes === null && proof.reasonCodes.length === 1 && proof.reasonCodes[0] === "PROVIDER_AVAILABLE_UNKNOWN", "Unknown provider quota alone may remain incomplete; actual fixture enumeration must complete");
    assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, BigInt(bytes.length), "Read-only observer must never overwrite the committed counter");
    let moveProved = false;
    if (mounts[1]) {
      acceptancePhase = "real-cross-mount-move-compensation";
      const target = await prisma.sharedSpace.create({ data: { name: `${options.fixture} target`, ownerId: actor.id, quotaBytes: 1024n ** 2n, nextcloudMountPoint: mounts[1], provisioningStatus: "ACTIVE" } });
      const move = await journal.beginStorageOperation({ kind: "MOVE", actorId: actor.id, documentId: committed.documentId, sourceSpaceId: source.id, targetSpaceId: target.id, sourceMount: mounts[0], targetMount: mounts[1], bytes: BigInt(bytes.length), expectedRevision: 1 });
      await journal.assertMoveStorageManifest(storage, move); await storage.moveDocumentFolder(mounts[0], committed.documentId, mounts[1]); await journal.markStorageWritten(move);
      await expire(move.id); assert.equal((await recovery.recoverStorageOperations(storage, { operationId: move.id })).recovered, 1);
      assert.ok(await guard.verify(guard.path(0, committed.storagePath!), headers));
      assert.equal((await prisma.document.findUniqueOrThrow({ where: { id: committed.documentId } })).spaceId, source.id);
      assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: source.id } })).usedBytes, BigInt(bytes.length));
      assert.equal((await prisma.sharedSpace.findUniqueOrThrow({ where: { id: target.id } })).usedBytes, 0n);
      assert.equal(await journal.reservedStorageBytes(prisma, target.id), 0n); moveProved = true;
    }
    result = { accepted: true, actualScanner: scan.engine, realPutDomainRollback: true, scopedRecoveryIdempotent: true, committedReceiptPreserved: true, boundedObserver: { status: observation.status, knownFiles: proof.knownPhysicalFiles, missing: proof.missingCount, unknown: proof.unknownCount }, crossMountMoveRollback: moveProved, fixtureId: options.fixture };
  } catch (error) {
    primaryFailed = true;
    console.error(JSON.stringify({ acceptanceFailure: "primary", phase: acceptancePhase, ...safeAcceptanceError(error) }));
    throw new Error("ISOLATED_ACCEPTANCE_PRIMARY_FAILED");
  } finally {
    // Cleanup only capabilities established by actual 201s and fresh content/ETag proof.
    guard.cleanup = true;
    try {
      acceptancePhase = "conditional-fixture-object-cleanup";
      for (const path of guard.objects.keys()) await guard.fetch(new URL(path, config.NEXTCLOUD_URL), { method: "DELETE", headers });
      acceptancePhase = "verified-empty-directory-cleanup";
      for (const path of [...guard.directories].sort((a, b) => b.split("/").length - a.split("/").length)) await guard.fetch(new URL(path, config.NEXTCLOUD_URL), { method: "DELETE", headers });
      assert.equal(guard.directories.size, 0);
      console.log(JSON.stringify({ fixtureCleanup: guard.emptyDirectoryFallbacks ? "conditional-files-and-explicit-nonatomic-empty-fixture-directories" : "verified-empty-conditional-delete", emptyFixtureDirectoryFallbacks: guard.emptyDirectoryFallbacks, directoryCleanupAtomic: guard.emptyDirectoryFallbacks === 0, requests: guard.requests }));
    } catch (error) {
      cleanupFailed = true;
      console.error(JSON.stringify({ acceptanceFailure: "cleanup", phase: acceptancePhase, ownedDirectoriesRemaining: guard.directories.size, ...safeAcceptanceError(error) }));
    } finally { await prisma.$disconnect().catch((error) => { cleanupFailed = true; console.error(JSON.stringify({ acceptanceFailure: "disconnect", phase: "isolated-client-disconnect", ...safeAcceptanceError(error) })); }); }
  }
  if (cleanupFailed || primaryFailed) throw new Error("ISOLATED_ACCEPTANCE_CLEANUP_FAILED");
  console.log(JSON.stringify(result));
}

if (/^accept-real-storage-recovery\.(?:ts|[cm]?js)$/.test(basename(process.argv[1] ?? ""))) {
  void runRealStorageAcceptance().catch((error) => { console.error(JSON.stringify({ accepted: false, phase: acceptancePhase, ...safeAcceptanceError(error), diagnostic: "Inspect isolated evidence; raw errors and credentials are suppressed" })); process.exitCode = 1; });
}
