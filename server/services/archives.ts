import { createActivityAudit } from "./audit.js";
import { ZipArchive } from "archiver";
import { createHash, randomUUID } from "node:crypto";
import type { ArchiveObjectOperation } from "@prisma/client";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FastifyBaseLogger } from "fastify";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { normalizeRelativePath } from "../lib/path.js";
import { prisma } from "../lib/prisma.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { archiveEntryLimit } from "../dms/archive.js";
import { isReservedDocumentPath } from "../dms/storage.js";
import { assertArchiveManifest, prepareArchiveManifest } from "./archive-documents.js";
import { archiveFolder, archiveDeadlineMs, archiveLeaseMs, beginArchiveUpload, expireArchiveJobs, markArchiveProviderCompleted, markArchiveUploadStarted, markArchiveWritten, publishArchive, recoverArchiveObjects, renewArchiveLease, requestArchiveRecovery, verifyArchiveObject, type ArchiveLease } from "./archive-operations.js";

type ArchiveEntry = { path: string; isDirectory: boolean; size: number };

class ArchiveCancelledError extends Error {
  constructor() {
    super("Archive job was cancelled.");
    this.name = "ArchiveCancelledError";
  }
}

function archiveErrorCode(error: unknown): string {
  if (error instanceof AppError) return error.code.slice(0, 80);
  return "ARCHIVE_UNEXPECTED";
}

function zipRootName(name: string): string {
  const safe = Array.from(name).map((character) => {
    const code = character.charCodeAt(0);
    return code <= 31 || code === 127 || character === "/" || character === "\\" ? "_" : character;
  }).join("");
  return safe.slice(0, 120) || "Ortak Alan";
}

export class ArchiveWorker {
  private running: Promise<void> | null = null;
  private stopped = false;
  private readonly timer: NodeJS.Timeout;
  private maintenance: Promise<void> | null = null;
  private readonly shutdown = new AbortController();

  constructor(
    private readonly config: AppConfig,
    private readonly nextcloud: NextcloudClient,
    private readonly logger: FastifyBaseLogger,
  ) {
    this.timer = setInterval(() => { this.wake(); this.recover(); }, 15_000);
    this.timer.unref();
    this.recover();
    this.wake();
  }

  private recover(): void {
    if (this.stopped || this.maintenance) return;
    this.maintenance = (async () => {
      await expireArchiveJobs();
      await recoverArchiveObjects(this.nextcloud, { signal: AbortSignal.any([this.shutdown.signal, AbortSignal.timeout(60_000)]) });
    })().catch((error) => this.logger.warn({ err: error }, "archive recovery deferred")) .finally(() => { this.maintenance = null; });
  }

  wake(): void {
    if (this.stopped || this.running) return;
    this.running = this.drain().catch((error) => this.logger.error({ err: error }, "archive drain failed")).finally(() => {
      this.running = null;
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    this.shutdown.abort(new Error("Archive worker stopped"));
    await Promise.all([this.running, this.maintenance]);
  }

  private async drain(): Promise<void> {
    while (!this.stopped) {
      const candidate = await prisma.archiveJob.findFirst({ where: { status: "QUEUED" }, orderBy: { createdAt: "asc" }, select: { id: true } });
      if (!candidate) return;
      const token = randomUUID();
      const claimed = await prisma.archiveJob.updateMany({
        where: { id: candidate.id, status: "QUEUED" },
        data: { status: "PROCESSING", progress: 1, startedAt: new Date(), completedAt: null, errorCode: null, leaseToken: token, leaseUntil: new Date(Date.now() + archiveLeaseMs), attempts: { increment: 1 } },
      });
      if (!claimed.count) continue;
      await this.process({ jobId: candidate.id, token });
    }
  }

  private async assertProcessing(lease: ArchiveLease, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    const current = await prisma.archiveJob.count({ where: { id: lease.jobId, status: "PROCESSING", leaseToken: lease.token, leaseUntil: { gt: new Date() } } });
    if (!current) throw new ArchiveCancelledError();
  }

  private async setProgress(lease: ArchiveLease, progress: number): Promise<void> {
    const result = await prisma.archiveJob.updateMany({
      where: { id: lease.jobId, status: "PROCESSING", leaseToken: lease.token, leaseUntil: { gt: new Date() } },
      data: { progress: Math.max(1, Math.min(99, Math.round(progress))) },
    });
    if (!result.count) throw new ArchiveCancelledError();
  }

  private async collectEntries(mountPoint: string, signal: AbortSignal, directory = "", budget = { count: 0 }): Promise<ArchiveEntry[]> {
    const entries = await this.nextcloud.listFiles(mountPoint, directory, signal, { maxEntries: Math.min(20_000, Math.max(1, archiveEntryLimit - budget.count)), maxResponseBytes: 8 * 1024 ** 2 });
    const result: ArchiveEntry[] = [];
    for (const entry of entries) {
      budget.count += 1;
      if (budget.count > archiveEntryLimit) throw new AppError(413, "ARCHIVE_TOO_MANY_FILES", "Arşiv dosya sayısı sistem sınırını aşıyor.");
      const path = normalizeRelativePath([directory, entry.name].filter(Boolean).join("/"));
      result.push({ path, isDirectory: entry.isDirectory, size: entry.isDirectory ? 0 : entry.size });
      if (entry.isDirectory) result.push(...await this.collectEntries(mountPoint, signal, path, budget));
    }
    return result;
  }

  private safeLocalPath(root: string, relativePath: string): string {
    const target = resolve(root, ...normalizeRelativePath(relativePath).split("/"));
    const prefix = resolve(root) + sep;
    if (target !== resolve(root) && !target.startsWith(prefix)) throw new AppError(400, "ARCHIVE_PATH_INVALID", "Arşivlenecek dosya yolu güvenli değil.");
    return target;
  }

  private async process(lease: ArchiveLease): Promise<void> {
    const jobId = lease.jobId;
    const job = await prisma.archiveJob.findUnique({ where: { id: jobId }, include: { space: true } });
    if (!job || job.status !== "PROCESSING" || job.leaseToken !== lease.token || !job.space.nextcloudMountPoint) return;
    const temporaryRoot = await mkdtemp(join(tmpdir(), "filehub-archive-"));
    const contentsRoot = join(temporaryRoot, "contents");
    const zipPath = join(temporaryRoot, `${job.id}.zip`);
    let operation: ArchiveObjectOperation | undefined;
    const localAbort = new AbortController();
    const signal = AbortSignal.any([localAbort.signal, this.shutdown.signal, AbortSignal.timeout(archiveDeadlineMs)]);
    let renewal: Promise<void> | null = null;
    const heartbeat = setInterval(() => {
      if (renewal) return;
      renewal = renewArchiveLease(lease).then((valid) => { if (!valid) localAbort.abort(new ArchiveCancelledError()); }).catch((error) => localAbort.abort(error)).finally(() => { renewal = null; });
    }, 20_000);
    heartbeat.unref();

    try {
      await mkdir(contentsRoot, { recursive: true });
      await createActivityAudit({ userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_PROCESSING", objectType: "archive", objectId: job.id, objectName: job.space.name, metadata: { provider: job.provider } });
      const collected = await this.collectEntries(job.space.nextcloudMountPoint, signal);
      const manifest = await prepareArchiveManifest(collected.filter((entry) => !entry.isDirectory).map((entry) => entry.path), job.spaceId, job.requestedById, this.config);
      const dmsFiles = new Map(manifest.entries.map((entry) => [entry.path, entry]));
      const dmsDirectories = new Set<string>();
      for (const entry of manifest.entries) {
        const segments = entry.path.split("/");
        dmsDirectories.add(segments[0]);
        dmsDirectories.add(`${segments[0]}/${segments[1]}`);
      }
      // Do not reveal empty orphan/document directory names through ZIP directory entries.
      const entries = collected.filter((entry) => !entry.isDirectory || !isReservedDocumentPath(entry.path) || dmsDirectories.has(entry.path));
      const totalBytes = entries.reduce((sum, entry) => sum + entry.size, 0);
      if (totalBytes > this.config.ARCHIVE_MAX_SIZE_BYTES) {
        throw new AppError(413, "ARCHIVE_TOO_LARGE", "Ortak alan arşiv boyutu sistem sınırını aşıyor.");
      }
      await this.setProgress(lease, 8);

      let downloadedBytes = 0;
      for (const entry of entries) {
        await this.assertProcessing(lease, signal);
        const target = this.safeLocalPath(contentsRoot, entry.path);
        if (entry.isDirectory) {
          await mkdir(target, { recursive: true });
          continue;
        }
        await mkdir(dirname(target), { recursive: true });
        const response = await this.nextcloud.downloadFile(job.space.nextcloudMountPoint, entry.path, signal);
        if (!response.body) throw new AppError(502, "ARCHIVE_SOURCE_EMPTY", "Arşiv kaynağı dosya servisinden okunamadı.");
        const expected = dmsFiles.get(entry.path);
        const hash = createHash("sha256");
        let actualSize = 0;
        const verify = new Transform({ transform: (chunk: Buffer, _encoding, callback) => {
          actualSize += chunk.length;
          downloadedBytes += chunk.length;
          if (downloadedBytes > this.config.ARCHIVE_MAX_SIZE_BYTES || (expected && actualSize > Number(expected.size))) return callback(new AppError(413, "ARCHIVE_SOURCE_SIZE_CHANGED", "Arşiv kaynağının boyutu doğrulanamıyor."));
          if (expected) hash.update(chunk);
          callback(null, chunk);
        } });
        await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), verify, createWriteStream(target), { signal });
        if (expected && (actualSize !== Number(expected.size) || hash.digest("hex") !== expected.sha256)) throw new AppError(409, "ARCHIVE_DOCUMENT_CHECKSUM", "Belge dosyasının bütünlüğü doğrulanamadığı için arşiv hazırlanamadı.");
        const downloadRatio = totalBytes > 0 ? downloadedBytes / totalBytes : 1;
        await this.setProgress(lease, 8 + downloadRatio * 62);
      }

      await this.assertProcessing(lease, signal);
      await this.setProgress(lease, 75);
      const output = createWriteStream(zipPath);
      const zip = new ZipArchive({ zlib: { level: 6 } });
      const abortZip = () => { zip.abort(); output.destroy(new ArchiveCancelledError()); };
      signal.addEventListener("abort", abortZip, { once: true });
      const archiveFinished = new Promise<void>((resolvePromise, rejectPromise) => {
        output.once("close", () => resolvePromise());
        output.once("error", rejectPromise);
        zip.once("error", rejectPromise);
        zip.on("warning", (warning) => this.logger.warn({ warning, jobId }, "archive warning"));
      });
      zip.pipe(output);
      zip.directory(contentsRoot, zipRootName(job.space.name));
      try { await Promise.all([zip.finalize(), archiveFinished]); } finally { signal.removeEventListener("abort", abortZip); }
      await this.setProgress(lease, 90);
      await this.assertProcessing(lease, signal);

      const archiveStat = await stat(zipPath);
      if (archiveStat.size > this.config.ARCHIVE_MAX_SIZE_BYTES) {
        throw new AppError(413, "ARCHIVE_TOO_LARGE", "Oluşturulan arşiv sistem sınırını aşıyor.");
      }
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(zipPath, { signal })) hash.update(chunk);
      await this.nextcloud.ensureServiceFolder(archiveFolder, signal);
      operation = await beginArchiveUpload(this.config, this.nextcloud, lease, BigInt(archiveStat.size), hash.digest("hex"), signal);
      await markArchiveUploadStarted(operation);
      await this.nextcloud.uploadServiceFile(operation.resultRef, createReadStream(zipPath, { signal }), archiveStat.size, signal, false);
      await markArchiveProviderCompleted(operation);
      const etag = await verifyArchiveObject(this.nextcloud, operation.resultRef, operation.sizeBytes, operation.sha256!, signal);
      await markArchiveWritten(operation, etag);
      await assertArchiveManifest(manifest, job.spaceId, job.requestedById, this.config);
      await publishArchive(lease, operation, manifest, etag);
    } catch (error) {
      if (operation) await requestArchiveRecovery(operation, error).catch((recoveryError) => this.logger.error({ err: recoveryError, jobId }, "archive recovery intent failed; durable journal retained"));
      {
        const code = archiveErrorCode(error);
        await prisma.archiveJob.updateMany({
          where: { id: job.id, status: "PROCESSING", leaseToken: lease.token },
          data: { status: "FAILED", completedAt: new Date(), errorCode: code, leaseToken: null, leaseUntil: null },
        });
        await createActivityAudit({ userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_FAILED", objectType: "archive", objectId: job.id, objectName: job.space.name, outcome: "FAILED", metadata: { code } }).catch(() => undefined);
        this.logger.error({ error: { code, name: error instanceof Error ? error.name : "UnknownError" }, jobId }, "archive job failed");
      }
    } finally {
      clearInterval(heartbeat);
      await renewal;
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  }

}
