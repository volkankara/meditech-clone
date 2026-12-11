import type { FastifyRequest } from "fastify";
import { assertDocumentVersionAccess, loadDocumentAccess, type DocumentAccess } from "../access/guard.js";
import type { AppConfig } from "../config.js";
import { archiveEntryLimit, archiveManifestSchema, type ArchiveDocumentManifest } from "../dms/archive.js";
import { assertScannedVersion } from "../dms/malware.js";
import { isReservedDocumentPath } from "../dms/storage.js";
import { AppError } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";
import { requireSpaceOwner } from "./access.js";

const mismatch = () => new AppError(409, "ARCHIVE_DOCUMENT_CHANGED", "Arşivdeki belge dosyaları artık doğrulanamıyor. Arşivi yeniden oluşturun.");

/** Snapshot each physical file once: logical metadata versions do not duplicate ZIP bytes. */
export async function prepareArchiveManifest(paths: string[], spaceId: string, userId: string, config: AppConfig): Promise<ArchiveDocumentManifest> {
  await requireSpaceOwner(spaceId, userId);
  const documentPaths = [...new Set(paths.filter(isReservedDocumentPath))];
  if (documentPaths.length > archiveEntryLimit) throw new AppError(413, "ARCHIVE_TOO_MANY_FILES", "Arşiv dosya sayısı sistem sınırını aşıyor.");
  const entries: ArchiveDocumentManifest["entries"] = [];
  for (let offset = 0; offset < documentPaths.length; offset += 500) {
    const batch = documentPaths.slice(offset, offset + 500);
    const versions = await prisma.documentVersion.findMany({
      where: { storagePath: { in: batch }, document: { spaceId, deletedAt: null } },
      orderBy: [{ sequence: "desc" }, { id: "desc" }],
      select: { id: true, documentId: true, storagePath: true, sha256: true, size: true, malwareScan: true, scanEngine: true },
      take: archiveEntryLimit + 1,
    });
    if (versions.length > archiveEntryLimit) throw new AppError(413, "ARCHIVE_TOO_MANY_FILES", "Arşiv sürüm sayısı sistem sınırını aşıyor.");
    const byPath = new Map<string, (typeof versions)[number]>();
    for (const version of versions) {
      assertScannedVersion(version, config);
      const previous = byPath.get(version.storagePath);
      if (previous && (previous.documentId !== version.documentId || previous.sha256 !== version.sha256 || previous.size !== version.size)) throw mismatch();
      if (!previous) byPath.set(version.storagePath, version);
    }
    for (const path of batch) {
      const version = byPath.get(path);
      if (!version) throw mismatch(); // Unknown/orphan/quarantined source is never silently exported.
      assertScannedVersion(version, config);
      entries.push({ documentId: version.documentId, versionId: version.id, path, sha256: version.sha256, size: version.size.toString() });
    }
  }
  const manifest = archiveManifestSchema.parse({ version: 1, entries });
  await assertArchiveManifest(manifest, spaceId, userId, config);
  return manifest;
}

/** Fresh policy + scan evidence, before ZIP publication and on every download, not only creation. */
export async function assertArchiveManifest(value: unknown, spaceId: string, userId: string, config: AppConfig, request?: FastifyRequest): Promise<ArchiveDocumentManifest> {
  await requireSpaceOwner(spaceId, userId);
  const parsed = archiveManifestSchema.safeParse(value);
  if (!parsed.success) throw new AppError(409, "ARCHIVE_REBUILD_REQUIRED", "Bu eski arşivin belge güvenliği doğrulanamıyor. Arşivi yeniden oluşturun.");
  const manifest = parsed.data;
  const checked = new Map<string, DocumentAccess>();
  for (let offset = 0; offset < manifest.entries.length; offset += 500) {
    const batch = manifest.entries.slice(offset, offset + 500);
    const versions = await prisma.documentVersion.findMany({
      where: { id: { in: batch.map((item) => item.versionId) } },
      select: { id: true, documentId: true, storagePath: true, sha256: true, size: true, malwareScan: true, scanEngine: true },
    });
    const byId = new Map(versions.map((version) => [version.id, version]));
    // Scan changes on another logical version sharing these same physical bytes also apply.
    const physicalVersions = await prisma.documentVersion.findMany({
      where: { storagePath: { in: batch.map((item) => item.path) }, document: { spaceId } },
      select: { storagePath: true, sha256: true, size: true, malwareScan: true, scanEngine: true },
      take: archiveEntryLimit + 1,
    });
    if (physicalVersions.length > archiveEntryLimit) throw mismatch();
    const expectedByPath = new Map(batch.map((entry) => [entry.path, entry]));
    for (const version of physicalVersions) {
      assertScannedVersion(version, config);
      const expected = expectedByPath.get(version.storagePath)!;
      if (version.sha256 !== expected.sha256 || version.size.toString() !== expected.size) throw mismatch();
    }
    for (const entry of batch) {
      const version = byId.get(entry.versionId);
      if (!version || version.documentId !== entry.documentId || version.storagePath !== entry.path || version.sha256 !== entry.sha256 || version.size.toString() !== entry.size) throw mismatch();
      assertScannedVersion(version, config);
      let access = checked.get(entry.documentId);
      if (!access) {
        access = await loadDocumentAccess(entry.documentId, userId, "download", request);
        if (access.space.id !== spaceId) throw mismatch();
        checked.set(entry.documentId, access);
      }
      assertDocumentVersionAccess(access, entry.versionId, request);
    }
  }
  return manifest;
}
