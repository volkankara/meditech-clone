// Explicit operator-only acceptance: no application writes, migrations, user changes or service restarts.
// Run only after authorization, with credentials supplied by the host's existing environment.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import JSZip from "jszip";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { AppConfig } from "../config.js";
import { MalwareScanner } from "../dms/malware.js";
import { AppError } from "../lib/errors.js";
import { NextcloudClient } from "../nextcloud/client.js";

const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const isCode = (code: string) => (error: unknown) => error instanceof AppError && error.code === code;
let phase = "AUTHORIZATION";
let fixtureForEvidence: string | null = null;
let cleanupPhase = "NOT_STARTED";
let primaryFailure: unknown;
let cleanupFailure: unknown;
let partialResults: Record<string, unknown> = {};

function safeFailure(error: unknown) {
  if (!(error instanceof Error)) return { type: "Unknown" };
  let detail = error.message.replace(/https?:\/\/[^\s]+/g, "[redacted-url]");
  for (const [key, value] of Object.entries(process.env)) {
    if (value && value.length >= 4 && /PASSWORD|SECRET|TOKEN|KEY|USER|DATABASE_URL|NEXTCLOUD_URL/.test(key)) {
      detail = detail.split(value).join("[redacted]");
    }
  }
  return { type: error.name, code: error instanceof AppError ? error.code : null, detail: detail.slice(0, 240) };
}

async function main() {
  const args = process.argv.slice(2);
  assert.ok(args.includes("--allow-service-fixtures"), "Explicit service-fixture authorization flag required");
  assert.ok(args.every((arg) => arg === "--allow-service-fixtures" || /^(?:--repository=|--clamav-socket=|--cleanup-fixture=)/.test(arg)), "Unknown acceptance argument");
  assert.equal(new Set(args.map((arg) => arg.split("=", 1)[0])).size, args.length, "Duplicate acceptance argument");
  const repository = args.find((arg) => arg.startsWith("--repository="))?.slice(13);
  const socketPath = args.find((arg) => arg.startsWith("--clamav-socket="))?.slice(16);
  const cleanupFixture = args.find((arg) => arg.startsWith("--cleanup-fixture="))?.slice(18);
  assert.ok(!cleanupFixture || /^FileHub-Acceptance-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(cleanupFixture), "Cleanup requires one exact synthetic fixture UUID");
  assert.ok(repository); assert.ok(socketPath);
  assert.ok(repository.startsWith("/") && socketPath.startsWith("/") && !socketPath.includes("\0"));
  for (const key of ["DATABASE_URL", "NEXTCLOUD_URL", "NEXTCLOUD_SERVICE_USER", "NEXTCLOUD_SERVICE_PASSWORD"] as const) assert.ok(process.env[key], `Missing ${key}`);
  const config = {
    NODE_ENV: "production", NEXTCLOUD_URL: process.env.NEXTCLOUD_URL!,
    NEXTCLOUD_SERVICE_USER: process.env.NEXTCLOUD_SERVICE_USER!, NEXTCLOUD_SERVICE_PASSWORD: process.env.NEXTCLOUD_SERVICE_PASSWORD!,
    DMS_MALWARE_SCANNER_MODE: "clamav", DMS_CLAMAV_SOCKET: socketPath,
    DMS_CLAMAV_HOST: "127.0.0.1", DMS_CLAMAV_PORT: 3310, DMS_CLAMAV_TIMEOUT_MS: 30_000,
  } as AppConfig;
  // Only existing mount metadata is read. Do not seed, sync accounts or mutate the live database.
  const require = createRequire(resolve(repository, "package.json"));
  const { PrismaClient } = require("@prisma/client") as typeof import("@prisma/client");
  const db = new PrismaClient({ log: [] });
  phase = "READ_ONLY_MOUNT_METADATA";
  let mount: string;
  try {
    const space = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL statement_timeout = '4000ms'`;
      return tx.sharedSpace.findFirstOrThrow({ where: { deletedAt: null, provisioningStatus: "ACTIVE", nextcloudMountPoint: { not: null } }, orderBy: { id: "asc" }, select: { nextcloudMountPoint: true } });
    }, { timeout: 5000, maxWait: 5000 });
    mount = space.nextcloudMountPoint!;
  } finally { await db.$disconnect(); }
  const fixture = cleanupFixture ?? `FileHub-Acceptance-${randomUUID()}`;
  fixtureForEvidence = fixture;
  const base = config.NEXTCLOUD_URL.replace(/\/$/, "");
  const serviceRoot = new URL(`${base}/remote.php/dav/files/${encodeURIComponent(config.NEXTCLOUD_SERVICE_USER)}`);
  const groupRoot = new URL(`${base}/remote.php/dav/groupfolders/${encodeURIComponent(config.NEXTCLOUD_SERVICE_USER)}/${encodeURIComponent(mount)}`);
  const serviceFixture = `${serviceRoot.pathname}/${fixture}`, groupFixture = `${groupRoot.pathname}/${fixture}`;
  const ownedFolders = new Set<string>(), operations: Record<string, number> = {}, results: Record<string, unknown> = {};
  partialResults = results;
  const signal = AbortSignal.timeout(120_000);
  const authorization = `Basic ${Buffer.from(`${config.NEXTCLOUD_SERVICE_USER}:${config.NEXTCLOUD_SERVICE_PASSWORD}`).toString("base64")}`;
  const inFixture = (path: string) => [serviceFixture, groupFixture].some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
  const guardedFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), method = init?.method ?? "GET";
    assert.equal(url.origin, serviceRoot.origin, "Acceptance must stay on the configured service");
    const readRoot = method === "PROPFIND" && [serviceRoot.pathname, groupRoot.pathname].includes(url.pathname);
    assert.ok(readRoot || inFixture(url.pathname), "Acceptance cannot access unrelated provider paths");
    assert.ok(["PROPFIND", "MKCOL", "PUT", "GET", "MOVE", "DELETE"].includes(method));
    if (method === "MOVE") {
      const destination = new URL(new Headers(init?.headers).get("Destination")!);
      assert.equal(destination.origin, serviceRoot.origin); assert.ok(inFixture(destination.pathname));
      assert.equal(new Headers(init?.headers).get("Overwrite"), "F");
    }
    const response = await fetch(input, { ...init, redirect: "error", signal: init?.signal ?? signal });
    operations[method] = (operations[method] ?? 0) + 1;
    if (method === "MKCOL") {
      assert.equal(response.status, 201, "Acceptance folder must be newly created, never adopted");
      ownedFolders.add(url.pathname);
    }
    return response;
  };
  const client = new NextcloudClient(config, guardedFetch);
  const scanner = new MalwareScanner(config);
  const clean = Buffer.from(`FileHub synthetic acceptance ${fixture}\nİstanbul belge yaşam döngüsü\n`, "utf8");
  const zip = new JSZip(); zip.file("synthetic.txt", clean);
  const zipBytes = await zip.generateAsync({ type: "nodebuffer" });
  const zipPath = `${fixture}/synthetic.zip`, textPath = `${fixture}/literal-{brace}.txt`, movedPath = `${fixture}/moved.txt`;
  const expected = new Map([[textPath, hash(clean)], [movedPath, hash(clean)], [zipPath, hash(zipBytes)]]);
  try {
    if (cleanupFixture) {
      // An explicit exact fixture is never adopted for testing or overwritten. Only proven bytes are removable.
      phase = "EXACT_FIXTURE_CLEANUP_PROOF";
      try { await client.listFiles(mount, fixture, signal, { maxEntries: 10, maxResponseBytes: 64 * 1024 }); ownedFolders.add(groupFixture); }
      catch (error) { if (!isCode("NEXTCLOUD_404")(error)) throw error; }
      const response = await guardedFetch(`${serviceRoot.origin}${serviceFixture}`, { method: "PROPFIND", signal, headers: { Authorization: authorization, Depth: "0" } });
      if (response.status !== 404) { assert.equal(response.status, 207); ownedFolders.add(serviceFixture); }
      await response.body?.cancel();
    } else {
    phase = "CLAMAV_CLEAN_SMALL";
    assert.equal((await scanner.assertClean(clean)).engine, "clamav-clamd");
    phase = "CLAMAV_CLEAN_20MIB";
    assert.equal((await scanner.assertClean(Buffer.alloc(20 * 1024 ** 2, 65))).engine, "clamav-clamd");
    // Official harmless EICAR 68-byte test string; never written to provider storage or disk.
    const eicar = Buffer.from("X5O!P%@AP[4" + "\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*", "ascii");
    assert.equal(eicar.length, 68);
    phase = "CLAMAV_EICAR";
    await assert.rejects(scanner.assertClean(eicar), isCode("DOCUMENT_MALWARE_DETECTED"));
    phase = "CLAMAV_UNAVAILABLE";
    await assert.rejects(new MalwareScanner({ ...config, DMS_CLAMAV_SOCKET: `/tmp/${fixture}-absent.sock`, DMS_CLAMAV_TIMEOUT_MS: 1000 }).assertClean(clean), isCode("MALWARE_SCANNER_UNAVAILABLE"));
    results.clamav = { clean: true, clean20MiB: true, eicarRejected: true, unavailableFailClosed: true, transport: "unix" };
    phase = "SERVICE_QUOTA";
    const serviceUsage = await client.getServiceStorageUsage(signal);
    phase = "GROUP_QUOTA";
    const groupUsage = await client.getStorageUsage(mount, signal);
    results.quota = { serviceUsedBytes: serviceUsage.usedBytes.toString(), serviceAvailableBytes: serviceUsage.availableBytes?.toString() ?? null, groupUsedBytes: groupUsage.usedBytes.toString(), groupAvailableBytes: groupUsage.availableBytes?.toString() ?? null, exactDeltaClaimed: false };
    phase = "GROUP_FIXTURE_CREATE";
    await client.createFolder(mount, fixture);
    phase = "SERVICE_FIXTURE_CREATE";
    await client.ensureServiceFolder(fixture, signal);
    phase = "GROUP_UPLOAD_LIST_DOWNLOAD_MOVE";
    await client.putFile(mount, textPath, clean, "text/plain", signal);
    const listing = await client.listFiles(mount, fixture, signal, { maxEntries: 10, maxResponseBytes: 64 * 1024 });
    assert.equal(listing.length, 1); assert.equal(listing[0].size, clean.length); assert.equal(listing[0].name, "literal-{brace}.txt");
    assert.equal(hash(Buffer.from(await (await client.downloadFile(mount, textPath, signal)).arrayBuffer())), hash(clean));
    await client.moveBetweenMounts(mount, textPath, mount, movedPath, signal);
    await assert.rejects(client.downloadFile(mount, textPath, signal), isCode("NEXTCLOUD_404"));
    assert.equal(hash(Buffer.from(await (await client.downloadFile(mount, movedPath, signal)).arrayBuffer())), hash(clean));
    results.groupFolder = { boundedListing: true, exactBytes: true, literalBracePath: true, move: true, crossMountClaimed: false };
    phase = "SERVICE_ZIP_CREATE";
    await client.uploadServiceFile(zipPath, Readable.from(zipBytes), zipBytes.length, signal, false);
    phase = "SERVICE_ZIP_IF_NONE_MATCH";
    await assert.rejects(client.uploadServiceFile(zipPath, Readable.from(zipBytes), zipBytes.length, signal, false), isCode("NEXTCLOUD_412"));
    phase = "SERVICE_ZIP_INFO";
    const info = await client.getServiceFileInfo(zipPath, signal); assert.equal(info.sizeBytes, BigInt(zipBytes.length));
    phase = "SERVICE_ZIP_CONDITIONAL_GET";
    const downloaded = await client.downloadServiceFile(zipPath, signal, info.etag);
    assert.equal(downloaded.headers.get("etag"), info.etag);
    assert.equal(hash(Buffer.from(await downloaded.arrayBuffer())), hash(zipBytes));
    const wrongEtag = `"${randomUUID()}"`;
    phase = "SERVICE_ZIP_STALE_GET";
    await assert.rejects(client.downloadServiceFile(zipPath, signal, wrongEtag), isCode("NEXTCLOUD_412"));
    phase = "SERVICE_ZIP_STALE_DELETE";
    await assert.rejects(client.deleteServiceFile(zipPath, signal, wrongEtag), isCode("NEXTCLOUD_412"));
    assert.equal((await client.getServiceFileInfo(zipPath, signal)).etag, info.etag);
    phase = "SERVICE_ZIP_PROVEN_DELETE";
    await client.deleteServiceFile(zipPath, signal, info.etag);
    await assert.rejects(client.getServiceFileInfo(zipPath, signal), isCode("NEXTCLOUD_404"));
    results.archive = { zipBytes: zipBytes.length, strongEtag: true, ifNoneMatch: true, conditionalGet: true, staleGetRejected: true, staleDeleteRejected: true, provenDelete: true };
    }
  } catch (error) { primaryFailure = error; } finally { await (async () => {
    // Never recursively remove an unknown tree. Preserve fixtures if an unexpected writer changed them.
    const cleanupSignal = AbortSignal.timeout(30_000);
    if (ownedFolders.has(groupFixture)) {
      cleanupPhase = "GROUP_LIST";
      const entries = await client.listFiles(mount, fixture, cleanupSignal, { maxEntries: 10, maxResponseBytes: 64 * 1024 });
      for (const entry of entries) {
        cleanupPhase = "GROUP_DOWNLOAD_PROOF";
        const path = `${fixture}/${entry.name}`;
        assert.ok(!entry.isDirectory && expected.has(path));
        // listFiles exposes unquoted DAV entity tags. HTTP GET may expose a different
        // negotiated representation tag (for example gzip); deletion uses the DAV tag.
        const etag = entry.etag ? `"${entry.etag}"` : null;
        assert.ok(etag && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag), "Cleanup requires a strong quoted ETag");
        const downloaded = await client.downloadFile(mount, path, cleanupSignal);
        const bytes = Buffer.from(await downloaded.arrayBuffer());
        assert.equal(hash(bytes), expected.get(path));
        cleanupPhase = "GROUP_CONDITIONAL_DELETE";
        const response = await guardedFetch(`${groupRoot.origin}${groupRoot.pathname}/${path}`, { method: "DELETE", signal: cleanupSignal, headers: { Authorization: authorization, "If-Match": etag } });
        assert.ok(response.ok, `Scoped group conditional delete failed with HTTP ${response.status}`); await response.body?.cancel();
      }
      cleanupPhase = "GROUP_EMPTY_LIST_VERIFY";
      assert.equal((await client.listFiles(mount, fixture, cleanupSignal, { maxEntries: 10, maxResponseBytes: 64 * 1024 })).length, 0);
      cleanupPhase = "GROUP_EMPTY_FOLDER_DELETE";
      await client.delete(mount, fixture, cleanupSignal);
    }
    if (ownedFolders.has(serviceFixture)) {
      cleanupPhase = "SERVICE_ZIP_PROOF";
      try {
        const info = await client.getServiceFileInfo(zipPath, cleanupSignal);
        assert.equal(hash(Buffer.from(await (await client.downloadServiceFile(zipPath, cleanupSignal, info.etag)).arrayBuffer())), expected.get(zipPath));
        await client.deleteServiceFile(zipPath, cleanupSignal, info.etag);
      } catch (error) { if (!isCode("NEXTCLOUD_404")(error)) throw error; }
      cleanupPhase = "SERVICE_EMPTY_DIRECTORY_XML";
      const listing = await guardedFetch(`${serviceRoot.origin}${serviceFixture}`, { method: "PROPFIND", signal: cleanupSignal, headers: { Authorization: authorization, Depth: "1", "Content-Type": "application/xml" }, body: '<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>' });
      assert.equal(listing.status, 207); assert.ok(listing.body);
      const reader = listing.body.getReader(), chunks: Uint8Array[] = []; let total = 0;
      try {
        while (true) { const row = await reader.read(); if (row.done) break; total += row.value.length; assert.ok(total <= 64 * 1024); chunks.push(row.value); }
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      const xml = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
      assert.ok(!/<!DOCTYPE|<!ENTITY/i.test(xml) && XMLValidator.validate(xml) === true);
      const rows = new XMLParser({ removeNSPrefix: true, parseTagValue: false }).parse(xml).multistatus?.response;
      const entries = Array.isArray(rows) ? rows : rows ? [rows] : [];
      assert.equal(entries.length, 1, "Preserve private fixture folder if unknown children appeared");
      assert.equal(new URL(String(entries[0].href), serviceRoot.origin).pathname.replace(/\/$/, ""), serviceFixture);
      await client.deleteServiceFile(fixture, cleanupSignal);
    }
    results.cleanup = { syntheticFilesRemoved: true, existingUserFilesChanged: false, applicationDatabaseWritten: false };
    cleanupPhase = "COMPLETE";
  })().catch((error: unknown) => { cleanupFailure = error; }); }
  if (primaryFailure || cleanupFailure) throw primaryFailure ?? cleanupFailure;
  console.log(JSON.stringify({ status: "PASS", mode: cleanupFixture ? "EXACT_FIXTURE_CLEANUP" : "SERVICE_ACCEPTANCE", fixture, runtime: process.version, platform: process.platform, arch: process.arch, testedAt: new Date().toISOString(), results, operations }));
}

main().catch((error: unknown) => {
  // Never print config, credentials, provider body or raw error stack into acceptance evidence.
  console.error(JSON.stringify({ status: "FAIL", phase, cleanupPhase, fixture: fixtureForEvidence, primary: safeFailure(primaryFailure ?? error), cleanup: cleanupFailure ? safeFailure(cleanupFailure) : null, partialResults }));
  process.exitCode = 1;
});
