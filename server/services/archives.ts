import { ZipArchive } from "archiver";
import { createHash } from "node:crypto";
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

const archiveFolder = "Buray-File-Hub-Arsivleri";
const archiveLifetimeMs = 7 * 24 * 60 * 60_000;
const staleProcessingMs = 30 * 60_000;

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

  constructor(
    private readonly config: AppConfig,
    private readonly nextcloud: NextcloudClient,
    private readonly logger: FastifyBaseLogger,
  ) {
    this.timer = setInterval(() => this.wake(), 15_000);
    this.timer.unref();
    void prisma.archiveJob.updateMany({
      where: { status: "PROCESSING", startedAt: { lt: new Date(Date.now() - staleProcessingMs) } },
      data: { status: "QUEUED", progress: 0, startedAt: null, errorCode: null },
    }).finally(() => this.wake());
  }

  wake(): void {
    if (this.stopped || this.running) return;
    this.running = this.drain().finally(() => {
      this.running = null;
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
  }

  private async drain(): Promise<void> {
    await this.expireReadyJobs();
    while (!this.stopped) {
      const candidate = await prisma.archiveJob.findFirst({ where: { status: "QUEUED" }, orderBy: { createdAt: "asc" }, select: { id: true } });
      if (!candidate) return;
      const claimed = await prisma.archiveJob.updateMany({
        where: { id: candidate.id, status: "QUEUED" },
        data: { status: "PROCESSING", progress: 1, startedAt: new Date(), completedAt: null, errorCode: null },
      });
      if (!claimed.count) continue;
      await this.process(candidate.id);
    }
  }

  private async assertProcessing(jobId: string): Promise<void> {
    const current = await prisma.archiveJob.findUnique({ where: { id: jobId }, select: { status: true } });
    if (current?.status !== "PROCESSING") throw new ArchiveCancelledError();
  }

  private async setProgress(jobId: string, progress: number): Promise<void> {
    const result = await prisma.archiveJob.updateMany({
      where: { id: jobId, status: "PROCESSING" },
      data: { progress: Math.max(1, Math.min(99, Math.round(progress))) },
    });
    if (!result.count) throw new ArchiveCancelledError();
  }

  private async collectEntries(mountPoint: string, directory = "", budget = { count: 0 }): Promise<ArchiveEntry[]> {
    const entries = await this.nextcloud.listFiles(mountPoint, directory);
    const result: ArchiveEntry[] = [];
    for (const entry of entries) {
      budget.count += 1;
      if (budget.count > archiveEntryLimit) throw new AppError(413, "ARCHIVE_TOO_MANY_FILES", "Arşiv dosya sayısı sistem sınırını aşıyor.");
      const path = normalizeRelativePath([directory, entry.name].filter(Boolean).join("/"));
      result.push({ path, isDirectory: entry.isDirectory, size: entry.isDirectory ? 0 : entry.size });
      if (entry.isDirectory) result.push(...await this.collectEntries(mountPoint, path, budget));
    }
    return result;
  }

  private safeLocalPath(root: string, relativePath: string): string {
    const target = resolve(root, ...normalizeRelativePath(relativePath).split("/"));
    const prefix = resolve(root) + sep;
    if (target !== resolve(root) && !target.startsWith(prefix)) throw new AppError(400, "ARCHIVE_PATH_INVALID", "Arşivlenecek dosya yolu güvenli değil.");
    return target;
  }

  private async process(jobId: string): Promise<void> {
    const job = await prisma.archiveJob.findUnique({ where: { id: jobId }, include: { space: true } });
    if (!job || job.status !== "PROCESSING" || !job.space.nextcloudMountPoint) return;
    const temporaryRoot = await mkdtemp(join(tmpdir(), "filehub-archive-"));
    const contentsRoot = join(temporaryRoot, "contents");
    const zipPath = join(temporaryRoot, `${job.id}.zip`);
    const resultRef = `${archiveFolder}/${job.id}.zip`;
    let uploaded = false;

    try {
      await mkdir(contentsRoot, { recursive: true });
      await prisma.activityLog.create({
        data: { userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_PROCESSING", objectType: "archive", objectId: job.id, objectName: job.space.name, metadata: { provider: job.provider } },
      });
      const collected = await this.collectEntries(job.space.nextcloudMountPoint);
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
      await this.setProgress(job.id, 8);

      let downloadedBytes = 0;
      for (const entry of entries) {
        await this.assertProcessing(job.id);
        const target = this.safeLocalPath(contentsRoot, entry.path);
        if (entry.isDirectory) {
          await mkdir(target, { recursive: true });
          continue;
        }
        await mkdir(dirname(target), { recursive: true });
        const response = await this.nextcloud.downloadFile(job.space.nextcloudMountPoint, entry.path);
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
        await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), verify, createWriteStream(target));
        if (expected && (actualSize !== Number(expected.size) || hash.digest("hex") !== expected.sha256)) throw new AppError(409, "ARCHIVE_DOCUMENT_CHECKSUM", "Belge dosyasının bütünlüğü doğrulanamadığı için arşiv hazırlanamadı.");
        const downloadRatio = totalBytes > 0 ? downloadedBytes / totalBytes : 1;
        await this.setProgress(job.id, 8 + downloadRatio * 62);
      }

      await this.assertProcessing(job.id);
      await this.setProgress(job.id, 75);
      const output = createWriteStream(zipPath);
      const zip = new ZipArchive({ zlib: { level: 6 } });
      const archiveFinished = new Promise<void>((resolvePromise, rejectPromise) => {
        output.once("close", () => resolvePromise());
        output.once("error", rejectPromise);
        zip.once("error", rejectPromise);
        zip.on("warning", (warning) => this.logger.warn({ warning, jobId }, "archive warning"));
      });
      zip.pipe(output);
      zip.directory(contentsRoot, zipRootName(job.space.name));
      await zip.finalize();
      await archiveFinished;
      await this.setProgress(job.id, 90);
      await this.assertProcessing(job.id);

      const archiveStat = await stat(zipPath);
      if (archiveStat.size > this.config.ARCHIVE_MAX_SIZE_BYTES) {
        throw new AppError(413, "ARCHIVE_TOO_LARGE", "Oluşturulan arşiv sistem sınırını aşıyor.");
      }
      await this.nextcloud.ensureServiceFolder(archiveFolder);
      await this.nextcloud.uploadServiceFile(resultRef, createReadStream(zipPath), archiveStat.size);
      uploaded = true;
      await assertArchiveManifest(manifest, job.spaceId, job.requestedById, this.config);
      const completedAt = new Date();
      const ready = await prisma.$transaction(async (tx) => {
        const changed = await tx.archiveJob.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { status: "READY", progress: 100, resultRef, sizeBytes: BigInt(archiveStat.size), dmsManifest: manifest, completedAt, expiresAt: new Date(completedAt.getTime() + archiveLifetimeMs), errorCode: null },
        });
        if (changed.count) await tx.activityLog.create({
          data: { userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_READY", objectType: "archive", objectId: job.id, objectName: job.space.name, metadata: { sizeBytes: archiveStat.size, expiresAt: new Date(completedAt.getTime() + archiveLifetimeMs).toISOString() } },
        });
        return changed;
      });
      if (!ready.count) {
        await this.nextcloud.deleteServiceFile(resultRef).catch(() => undefined);
        throw new ArchiveCancelledError();
      }
    } catch (error) {
      if (uploaded) await this.nextcloud.deleteServiceFile(resultRef).catch(() => this.logger.warn({ jobId }, "unpublished archive cleanup failed"));
      if (error instanceof ArchiveCancelledError) {
        await prisma.activityLog.create({
          data: { userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_CANCELLED", objectType: "archive", objectId: job.id, objectName: job.space.name },
        }).catch(() => undefined);
      } else {
        const code = archiveErrorCode(error);
        await prisma.archiveJob.updateMany({
          where: { id: job.id, status: "PROCESSING" },
          data: { status: "FAILED", completedAt: new Date(), errorCode: code },
        });
        await prisma.activityLog.create({
          data: { userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_FAILED", objectType: "archive", objectId: job.id, objectName: job.space.name, outcome: "FAILED", metadata: { code } },
        }).catch(() => undefined);
        this.logger.error({ error: { code, name: error instanceof Error ? error.name : "UnknownError" }, jobId }, "archive job failed");
      }
    } finally {
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  }

  private async expireReadyJobs(): Promise<void> {
    const expired = await prisma.archiveJob.findMany({
      where: { status: "READY", expiresAt: { lte: new Date() }, resultRef: { not: null } },
      include: { space: { select: { name: true } } },
      take: 20,
    });
    for (const job of expired) {
      try {
        await this.nextcloud.deleteServiceFile(job.resultRef!);
        await prisma.$transaction([
          prisma.archiveJob.update({ where: { id: job.id }, data: { status: "EXPIRED", resultRef: null, completedAt: new Date() } }),
          prisma.activityLog.create({ data: { userId: job.requestedById, spaceId: job.spaceId, action: "ARCHIVE_EXPIRED", objectType: "archive", objectId: job.id, objectName: job.space.name } }),
        ]);
      } catch (error) {
        this.logger.warn({ err: error, jobId: job.id }, "expired archive cleanup failed");
      }
    }
  }
}
