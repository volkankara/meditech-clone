import { AppError } from "../lib/errors.js";
import { safePathSegments } from "../lib/path.js";
import type { NextcloudClient } from "../nextcloud/client.js";
import { sanitizeDocumentFilename } from "./files.js";
import { storageWriteDeadlineMs } from "./storage-operations.js";

/**
 * Belge Merkezi dosyaları ortak alanın Nextcloud Team Folder'ı içinde ayrılmış bir sistem klasöründe tutulur.
 * Klasör dosya gezgininde gizlenir ve dosya rotaları üzerinden yeniden adlandırılamaz/silinemez;
 * böylece belge sürüm kayıtları ile fiziksel dosyalar arasındaki bağ korunur. Kota, arşiv ve alan
 * yaşam döngüsü kuralları bu klasör için de aynen geçerlidir.
 */
const documentRootFolder = ".belge-merkezi";

export function isReservedDocumentPath(relativePath: string): boolean {
  const segments = safePathSegments(relativePath);
  return segments.length > 0 && segments[0].normalize("NFC") === documentRootFolder;
}

/** Dosya rotaları Belge Merkezi klasörüne dokunamaz; belgeler yalnız DMS API'si üzerinden yönetilir. */
export function assertNotReservedPath(relativePath: string): void {
  if (isReservedDocumentPath(relativePath)) {
    throw new AppError(403, "DOCUMENT_FOLDER_RESERVED", "Bu klasör Belge Merkezi tarafından yönetilir; dosya işlemleri Belge Merkezi ekranından yapılır.");
  }
}

function documentFolderPath(documentId: string): string {
  return `${documentRootFolder}/${documentId}`;
}

/** Sürüm dosyasının ortak alan köküne göre yolu. Sürüm kimliği benzersizliği garanti eder. */
export function documentStoragePath(documentId: string, versionId: string, filename: string): string {
  const safe = sanitizeDocumentFilename(filename).slice(0, 180);
  return `${documentFolderPath(documentId)}/${versionId}_${safe}`;
}

export class DocumentStorage {
  constructor(private readonly nextcloud: NextcloudClient) {}

  async put(mountPoint: string, storagePath: string, bytes: Buffer, contentType: string, signal = AbortSignal.timeout(storageWriteDeadlineMs)): Promise<void> {
    const segments = safePathSegments(storagePath);
    if (segments.length !== 3 || segments[0] !== documentRootFolder) {
      throw new AppError(500, "DOCUMENT_STORAGE_PATH_INVALID", "Belge depolama yolu beklenen biçimde değil.");
    }
    await this.nextcloud.ensureFolder(mountPoint, documentRootFolder, signal);
    await this.nextcloud.ensureFolder(mountPoint, `${segments[0]}/${segments[1]}`, signal);
    await this.nextcloud.putFile(mountPoint, storagePath, bytes, contentType, signal);
  }

  async get(mountPoint: string, storagePath: string, signal?: AbortSignal): Promise<Response> {
    return this.nextcloud.downloadFile(mountPoint, storagePath, signal);
  }

  async delete(mountPoint: string, storagePath: string, signal = AbortSignal.timeout(storageWriteDeadlineMs)): Promise<void> {
    try {
      await this.nextcloud.delete(mountPoint, storagePath, signal);
    } catch (error) {
      if (error instanceof AppError && error.code === "NEXTCLOUD_404") return;
      throw error;
    }
  }

  /** Belgenin tüm sürüm dosyalarını başka bir ortak alanın klasörüne taşır (belge kabul yönlendirmesi). */
  async moveDocumentFolder(sourceMountPoint: string, documentId: string, targetMountPoint: string, signal = AbortSignal.timeout(storageWriteDeadlineMs)): Promise<void> {
    await this.nextcloud.ensureFolder(targetMountPoint, documentRootFolder, signal);
    await this.nextcloud.moveBetweenMounts(sourceMountPoint, documentFolderPath(documentId), targetMountPoint, documentFolderPath(documentId), signal);
  }

  async folderExists(mountPoint: string, documentId: string, signal = AbortSignal.timeout(storageWriteDeadlineMs)): Promise<boolean> {
    try { await this.nextcloud.listFiles(mountPoint, documentFolderPath(documentId), signal); return true; }
    catch (error) { if (error instanceof AppError && error.code === "NEXTCLOUD_404") return false; throw error; }
  }

  async listDocumentFiles(mountPoint: string, documentId: string, signal = AbortSignal.timeout(storageWriteDeadlineMs)) {
    try { return await this.nextcloud.listFiles(mountPoint, documentFolderPath(documentId), signal); }
    catch (error) { if (error instanceof AppError && error.code === "NEXTCLOUD_404") return []; throw error; }
  }
}
