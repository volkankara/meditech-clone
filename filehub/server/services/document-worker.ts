import { createActivityAudit } from "./audit.js";
import { fork } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { Prisma, type MalwareScanStatus } from "@prisma/client";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppConfig } from "../config.js";
import { normalizeSearchText, type ValidatedPage } from "../dms/domain.js";
import { MalwareScanner } from "../dms/malware.js";
import type { DocumentStorage } from "../dms/storage.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { classifyAndRoute } from "./intake.js";
import { enqueueProcessingFailureNotification } from "./notifications.js";
import { recoverStorageOperations } from "./storage-recovery.js";
import { assertNoActiveStorageOperation } from "./storage-operations.js";
import { NextcloudClient } from "../nextcloud/client.js";
import { observeStorageDrift, storageObservationLimits } from "./storage-reconciliation.js";

export type ClaimedDocumentJob = { id: string; versionId: string; leaseToken: string; attempts: number };
const leaseMs = 60_000;

/** SKIP LOCKED allows independent processes to claim different jobs; token fences stale workers. */
export async function claimDocumentJob(maxAttempts: number): Promise<ClaimedDocumentJob | null> {
  const token = randomUUID();
  return prisma.$transaction(async (tx) => {
    // Expired final attempts have no retry left and must not remain PROCESSING forever.
    const expired = await tx.$queryRaw<Array<{ id: string; versionId: string; attempts: number }>>(Prisma.sql`
      UPDATE "DocumentJob" SET "status" = 'FAILED', "deadLetterAt" = timezone('utc', now()),
        "leaseToken" = NULL, "leaseUntil" = NULL, "error" = 'Worker lease expired after final attempt'
      WHERE "id" IN (SELECT "id" FROM "DocumentJob"
        WHERE "status" = 'PROCESSING' AND "leaseUntil" < timezone('utc', now()) AND "attempts" >= ${maxAttempts}
        ORDER BY "leaseUntil", "id" LIMIT 50 FOR UPDATE SKIP LOCKED)
      RETURNING "id", "versionId", "attempts"
    `);
    if (expired.length) {
      await tx.documentVersion.updateMany({ where: { id: { in: expired.map((job) => job.versionId) } }, data: { processing: "FAILED", error: "Worker lease expired after final attempt" } });
      await tx.documentVersion.updateMany({ where: { id: { in: expired.map((job) => job.versionId) }, malwareScan: "SCANNING" }, data: { malwareScan: "ERROR" } });
      for (const job of expired) await enqueueProcessingFailureNotification(tx, job.id, job.versionId, job.attempts);
    }
    const jobs = await tx.$queryRaw<ClaimedDocumentJob[]>(Prisma.sql`
      UPDATE "DocumentJob" AS job
      SET "status" = 'PROCESSING', "attempts" = job."attempts" + 1,
        "leaseToken" = ${token}::uuid, "leaseUntil" = timezone('utc', now()) + ${leaseMs} * interval '1 millisecond',
        "updatedAt" = timezone('utc', now())
      WHERE job."id" = (
        SELECT j."id" FROM "DocumentJob" j
        JOIN "DocumentVersion" v ON v."id" = j."versionId"
        JOIN "Document" d ON d."id" = v."documentId"
        JOIN "SharedSpace" s ON s."id" = d."spaceId"
        WHERE j."deadLetterAt" IS NULL AND j."attempts" < ${maxAttempts}
          AND j."nextAttemptAt" <= timezone('utc', now())
          AND (j."status" = 'QUEUED' OR (j."status" = 'PROCESSING' AND j."leaseUntil" < timezone('utc', now())))
          AND d."deletedAt" IS NULL AND s."deletedAt" IS NULL AND s."closedAt" IS NULL
          AND s."provisioningStatus" = 'ACTIVE' AND v."malwareScan" <> 'INFECTED'
          AND NOT EXISTS (SELECT 1 FROM "StorageOperation" op WHERE op."documentId" = d."id"
            AND op."status" IN ('PENDING', 'WRITTEN', 'RECOVERING', 'REVIEW_REQUIRED'))
        ORDER BY j."createdAt", j."id" FOR UPDATE OF j SKIP LOCKED LIMIT 1
      ) RETURNING job."id", job."versionId", job."leaseToken", job."attempts"
    `);
    return jobs[0] ?? null;
  });
}

export async function renewDocumentJob(job: ClaimedDocumentJob): Promise<boolean> {
  const changed = await prisma.documentJob.updateMany({
    where: { id: job.id, leaseToken: job.leaseToken, status: "PROCESSING", leaseUntil: { gt: new Date() } },
    data: { leaseUntil: new Date(Date.now() + leaseMs) },
  });
  return changed.count === 1;
}

async function updateLeasedVersion(job: ClaimedDocumentJob, data: Prisma.DocumentVersionUpdateInput): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const owned = await tx.documentJob.updateMany({
      where: { id: job.id, leaseToken: job.leaseToken, status: "PROCESSING", leaseUntil: { gt: new Date() } },
      data: { leaseUntil: new Date(Date.now() + leaseMs) },
    });
    if (!owned.count) throw new Error("Lease lost");
    await tx.documentVersion.update({ where: { id: job.versionId }, data });
  });
}

export async function finishDocumentJob(job: ClaimedDocumentJob, pages: ValidatedPage[], processor: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.documentJob.updateMany({
      where: { id: job.id, leaseToken: job.leaseToken, status: "PROCESSING", leaseUntil: { gt: new Date() } },
      data: { status: "READY", leaseToken: null, leaseUntil: null, error: "", deadLetterAt: null },
    });
    if (!updated.count) return false;
    const version = await tx.documentVersion.findUniqueOrThrow({ where: { id: job.versionId }, include: { document: true } });
    if (version.malwareScan !== "CLEAN") throw new Error("Document is not clean");
    // Replace all pages atomically: no partly written extraction is exposed, no stale attempt overwrites READY.
    await tx.documentPage.deleteMany({ where: { versionId: job.versionId } });
    for (let offset = 0; offset < pages.length; offset += 200) {
      await tx.documentPage.createMany({ data: pages.slice(offset, offset + 200).map((page) => ({ ...page, versionId: job.versionId, searchText: normalizeSearchText(page.text) })) });
    }
    await tx.documentVersion.update({ where: { id: job.versionId }, data: { processing: "READY", pageCount: pages.length, processor, error: "" } });
    const space = await tx.sharedSpace.findUniqueOrThrow({ where: { id: version.document.spaceId }, select: { kind: true } });
    if (space.kind === "INTAKE" && version.document.currentVersionId === version.id) {
      await tx.dmsOutbox.upsert({
        where: { uniqueKey: `intake-process:${version.id}` }, update: {},
        create: { eventName: "INTAKE_PROCESSING_COMPLETED", uniqueKey: `intake-process:${version.id}`, payload: { documentId: version.documentId, versionId: version.id, actorId: version.document.createdById } },
      });
    }
    await createActivityAudit({
      action: "DOCUMENT_PROCESSED", objectType: "document", objectId: version.documentId,
      objectName: version.document.title, spaceId: version.document.spaceId, documentVersion: version.sequence,
      metadata: { versionId: job.versionId, processor, pages: pages.length, serverWorker: true },
    }, tx);
    return true;
  });
}

export async function failDocumentJob(job: ClaimedDocumentJob, maxAttempts: number, error: string, permanent = false, malwareScan?: MalwareScanStatus): Promise<boolean> {
  const dead = permanent || job.attempts >= maxAttempts;
  return prisma.$transaction(async (tx) => {
    const updated = await tx.documentJob.updateMany({
      where: { id: job.id, leaseToken: job.leaseToken, status: "PROCESSING", leaseUntil: { gt: new Date() } },
      data: {
        status: dead ? "FAILED" : "QUEUED", error: error.slice(0, 300), leaseToken: null, leaseUntil: null,
        deadLetterAt: dead ? new Date() : null, nextAttemptAt: new Date(Date.now() + Math.min(300_000, 1000 * 2 ** job.attempts)),
      },
    });
    if (!updated.count) return false;
    await tx.documentVersion.update({ where: { id: job.versionId }, data: {
      processing: dead ? "FAILED" : "QUEUED", error: error.slice(0, 300), ...(malwareScan ? { malwareScan, scanEngine: "", scannedAt: null } : {}),
    } });
    if (dead) await enqueueProcessingFailureNotification(tx, job.id, job.versionId, job.attempts);
    return true;
  });
}

/** Parser is isolated with a wall-clock limit and V8 heap budget; it cannot access DB credentials. */
export function extractInChild(bytes: Buffer, mime: string, config: AppConfig, signal: AbortSignal): Promise<{ pages: ValidatedPage[]; processor: string }> {
  return new Promise((resolve, reject) => {
    const child = fork(new URL("../dms/processing-child.ts", import.meta.url), [], {
      execArgv: ["--import", "tsx", "--max-old-space-size=512"], serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: { PATH: process.env.PATH, NODE_ENV: "production" },
    });
    let settled = false;
    const finish = (error?: Error, result?: { pages: ValidatedPage[]; processor: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      child.kill("SIGKILL");
      if (error) reject(error); else resolve(result!);
    };
    const abort = () => finish(new Error("Processing aborted"));
    const timer = setTimeout(() => finish(new Error("Processing timed out")), config.DMS_PROCESSING_TIMEOUT_MS);
    signal.addEventListener("abort", abort, { once: true });
    child.on("error", () => finish(new Error("Processing process unavailable")));
    child.on("exit", () => finish(new Error("Processing process exited")));
    child.on("message", (message: { result?: { pages: ValidatedPage[]; processor: string }; error?: string }) => {
      if (message.result) finish(undefined, message.result); else finish(new Error("Belge sunucuda işlenemedi."));
    });
    child.send({ bytes, mime, languagePath: config.DMS_OCR_LANGUAGE_PATH });
    if (signal.aborted) abort();
  });
}

export class DocumentWorker {
  private readonly scanner: MalwareScanner;
  private recoveryTimer?: ReturnType<typeof setInterval>;
  private recoveryTask?: Promise<void>;
  private recoveryController?: AbortController;
  private observationTimer?: ReturnType<typeof setInterval>;
  private observationTask?: Promise<void>;
  private observationController?: AbortController;
  constructor(private readonly config: AppConfig, private readonly storage: DocumentStorage) {
    this.scanner = new MalwareScanner(config);
  }

  /** Recovery runs independently of long extraction jobs, once at startup and on bounded ticks. */
  startRecovery(): void {
    if (this.recoveryTimer) return;
    const tick = () => {
      if (this.recoveryTask) return;
      const controller = new AbortController();
      this.recoveryController = controller;
      this.recoveryTask = recoverStorageOperations(this.storage, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]) })
        .then((result) => { if (result.reviewRequired || result.failed) console.warn("Document storage recovery requires attention", result); })
        .catch(() => { console.error("Document storage recovery database operation failed"); })
        .finally(() => { this.recoveryTask = undefined; this.recoveryController = undefined; });
    };
    this.recoveryTimer = setInterval(tick, 30_000);
    this.recoveryTimer.unref();
    tick();
    // Independent read-only observer; long parser/recovery work cannot starve reporting.
    const observe = () => {
      if (this.observationTask) return;
      const controller = new AbortController(); this.observationController = controller;
      this.observationTask = observeStorageDrift(new NextcloudClient(this.config), { signal: controller.signal })
        .then((result) => { if (!result.busy && result.status !== "COMPLETE") console.warn("Storage drift observation requires attention", { runId: result.runId, status: result.status }); })
        .catch(() => { console.error("Storage drift observation could not persist evidence"); })
        .finally(() => { this.observationTask = undefined; this.observationController = undefined; });
    };
    this.observationTimer = setInterval(observe, storageObservationLimits.intervalMs); this.observationTimer.unref(); observe();
  }

  async stopRecovery(): Promise<void> {
    clearInterval(this.recoveryTimer);
    this.recoveryTimer = undefined;
    this.recoveryController?.abort();
    clearInterval(this.observationTimer); this.observationTimer = undefined;
    this.observationController?.abort();
    await Promise.all([this.recoveryTask, this.observationTask]);
  }

  async runOnce(): Promise<boolean> {
    if (await this.runRoutingOutboxOnce()) return true;
    const job = await claimDocumentJob(this.config.DMS_PROCESSING_MAX_ATTEMPTS);
    if (!job) return false;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), this.config.DMS_PROCESSING_TIMEOUT_MS);
    let renewing = false;
    const heartbeat = setInterval(async () => {
      if (renewing) return;
      renewing = true;
      try { if (!await renewDocumentJob(job)) controller.abort(); }
      catch { controller.abort(); }
      finally { renewing = false; }
    }, 15_000);
    try {
      const version = await prisma.documentVersion.findUniqueOrThrow({ where: { id: job.versionId }, include: { document: { include: { space: true } } } });
      await prisma.$transaction((tx) => assertNoActiveStorageOperation(tx, version.documentId));
      const mount = version.document.space.nextcloudMountPoint;
      if (!mount) throw new Error("Storage is not ready");
      const response = await this.storage.get(mount, version.storagePath, controller.signal);
      if (!response.ok || !response.body) throw new Error("Storage download failed");
      const reader = response.body.getReader();
      const cancelDownload = () => { void reader.cancel().catch(() => undefined); };
      controller.signal.addEventListener("abort", cancelDownload, { once: true });
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.length;
          if (length > this.config.DMS_MAX_DOCUMENT_BYTES) throw new Error("Document size exceeds limit");
          chunks.push(value);
        }
      } finally {
        controller.signal.removeEventListener("abort", cancelDownload);
        await reader.cancel().catch(() => undefined);
      }
      controller.signal.throwIfAborted();
      const bytes = Buffer.concat(chunks);
      if (BigInt(bytes.length) !== version.size || createHash("sha256").update(bytes).digest("hex") !== version.sha256) {
        throw new AppError(409, "DOCUMENT_CHECKSUM_MISMATCH", "Depolanan dosyanın bütünlüğü doğrulanamadı.");
      }
      await updateLeasedVersion(job, { malwareScan: "SCANNING", processing: "PROCESSING" });
      const scan = await this.scanner.assertClean(bytes);
      if (controller.signal.aborted || !await renewDocumentJob(job)) throw new Error("Lease lost");
      await updateLeasedVersion(job, { malwareScan: "CLEAN", scanEngine: scan.engine, scannedAt: new Date() });
      const result = await extractInChild(bytes, version.mime, this.config, controller.signal);
      await finishDocumentJob(job, result.pages, result.processor);
    } catch (error) {
      const code = error instanceof AppError ? error.code : "DOCUMENT_PROCESSING_FAILED";
      const permanent = code === "DOCUMENT_MALWARE_DETECTED" || code === "DOCUMENT_CHECKSUM_MISMATCH";
      const scanStatus = code === "DOCUMENT_MALWARE_DETECTED" ? "INFECTED" : permanent || code === "MALWARE_SCANNER_UNAVAILABLE" ? "ERROR" : undefined;
      await failDocumentJob(job, this.config.DMS_PROCESSING_MAX_ATTEMPTS, code, permanent, scanStatus);
    } finally { clearInterval(heartbeat); clearTimeout(deadline); }
    return true;
  }

  /** Durable routing follows extraction even when the browser/API process has closed. */
  async runRoutingOutboxOnce(eventId?: string): Promise<boolean> {
    if (eventId !== undefined) z.uuid().parse(eventId);
    const token = randomUUID();
    await prisma.$executeRaw(Prisma.sql`
      UPDATE "DmsOutbox" SET "status" = 'FAILED', "deadLetterAt" = timezone('utc', now()),
        "leaseToken" = NULL, "leaseUntil" = NULL, "error" = 'Final delivery lease expired'
      WHERE "eventName" = 'INTAKE_PROCESSING_COMPLETED' AND "status" = 'PROCESSING' AND "leaseUntil" < timezone('utc', now()) AND "attempts" >= ${this.config.DMS_PROCESSING_MAX_ATTEMPTS}
        AND (${eventId ?? null}::uuid IS NULL OR "id" = ${eventId ?? null}::uuid)
    `);
    const claimed = await prisma.$queryRaw<Array<{ id: string; payload: Prisma.JsonValue; attempts: number }>>(Prisma.sql`
      UPDATE "DmsOutbox" e SET "status" = 'PROCESSING', "attempts" = e."attempts" + 1,
        "leaseToken" = ${token}::uuid, "leaseUntil" = timezone('utc', now()) + interval '5 minutes'
      WHERE e."id" = (SELECT "id" FROM "DmsOutbox"
        WHERE "eventName" = 'INTAKE_PROCESSING_COMPLETED' AND "deadLetterAt" IS NULL
          AND (${eventId ?? null}::uuid IS NULL OR "id" = ${eventId ?? null}::uuid)
          AND "attempts" < ${this.config.DMS_PROCESSING_MAX_ATTEMPTS} AND "nextAttemptAt" <= timezone('utc', now())
          AND ("status" = 'QUEUED' OR ("status" = 'PROCESSING' AND "leaseUntil" < timezone('utc', now())))
          AND NOT EXISTS (SELECT 1 FROM "StorageOperation" op
            WHERE op."documentId"::text = "DmsOutbox"."payload"->>'documentId'
              AND op."status" IN ('PENDING', 'WRITTEN', 'RECOVERING', 'REVIEW_REQUIRED'))
        ORDER BY "createdAt", "id" FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING e."id", e."payload", e."attempts"
    `);
    const event = claimed[0];
    if (!event) return false;
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 180_000);
    let renewing = false;
    const heartbeat = setInterval(async () => {
      if (renewing) return;
      renewing = true;
      try { if (!await renewRoutingOutboxLease(event.id, token)) controller.abort(); }
      catch { controller.abort(); }
      finally { renewing = false; }
    }, 20_000);
    try {
      const payload = z.object({ documentId: z.string().uuid(), versionId: z.string().uuid(), actorId: z.string().uuid() }).parse(event.payload);
      const document = await prisma.document.findUnique({ where: { id: payload.documentId }, include: { space: true } });
      if (document && !document.deletedAt && !document.space.deletedAt && document.space.kind === "INTAKE" && document.currentVersionId === payload.versionId) {
        if (document.space.closedAt || document.space.provisioningStatus !== "ACTIVE") throw new Error("Intake temporarily unavailable");
        const request = {
          id: `outbox:${event.id}`, ip: "127.0.0.1", auth: { userId: payload.actorId },
          log: { error: () => console.error("Intake routing storage compensation failed"), warn: () => undefined },
        } as unknown as FastifyRequest;
        await classifyAndRoute(this.storage, this.config, request, payload.actorId, payload.documentId, undefined, { outboxId: event.id, leaseToken: token, expectedVersionId: payload.versionId, signal: controller.signal });
      }
      controller.signal.throwIfAborted();
      await prisma.dmsOutbox.updateMany({ where: { id: event.id, leaseToken: token, status: "PROCESSING", leaseUntil: { gt: new Date() } }, data: { status: "READY", completedAt: new Date(), leaseToken: null, leaseUntil: null, error: "" } });
    } catch (error) {
      // A newer revision owns its own event. Do not retry an obsolete classification snapshot.
      if (error instanceof AppError && error.code === "INTAKE_ROUTING_STALE") {
        await prisma.dmsOutbox.updateMany({ where: { id: event.id, leaseToken: token, status: "PROCESSING", leaseUntil: { gt: new Date() } }, data: { status: "READY", completedAt: new Date(), leaseToken: null, leaseUntil: null, error: "" } });
        return true;
      }
      const dead = event.attempts >= this.config.DMS_PROCESSING_MAX_ATTEMPTS;
      await prisma.dmsOutbox.updateMany({ where: { id: event.id, leaseToken: token, status: "PROCESSING", leaseUntil: { gt: new Date() } }, data: {
        status: dead ? "FAILED" : "QUEUED", deadLetterAt: dead ? new Date() : null,
        leaseToken: null, leaseUntil: null, error: "Intake routing delivery failed",
        nextAttemptAt: new Date(Date.now() + 1000 * 2 ** event.attempts),
      } });
    } finally { clearInterval(heartbeat); clearTimeout(deadline); }
    return true;
  }
}

export async function renewRoutingOutboxLease(id: string, leaseToken: string): Promise<boolean> {
  const renewed = await prisma.dmsOutbox.updateMany({
    where: { id, leaseToken, eventName: "INTAKE_PROCESSING_COMPLETED", status: "PROCESSING", leaseUntil: { gt: new Date() } },
    data: { leaseUntil: new Date(Date.now() + 300_000) },
  });
  return renewed.count === 1;
}
