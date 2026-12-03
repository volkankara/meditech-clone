import { XMLParser, XMLValidator } from "fast-xml-parser";
import { Readable } from "node:stream";
import type { AppConfig } from "../config.js";
import { AppError } from "../lib/errors.js";
import { encodeDavPath, normalizeRelativePath } from "../lib/path.js";

type FetchBody = BodyInit | Readable | null | undefined;

export interface DavEntry {
  href: string;
  path: string;
  name: string;
  isDirectory: boolean;
  size: number;
  contentType: string | null;
  etag: string | null;
  fileId: string | null;
  permissions: string | null;
  modifiedAt: string | null;
}

export interface CreatedGroupFolder {
  id: number;
  mountPoint: string;
}

export interface CreatedShare {
  id: number;
  token: string;
  url: string;
}

export interface StorageUsage {
  usedBytes: bigint;
  availableBytes: bigint | null;
}

export interface DavListingBounds { maxEntries: number; maxResponseBytes: number }
const successfulDavStatus = (value: unknown) => /^HTTP\/\d(?:\.\d)?\s+200(?:\s|$)/.test(String(value ?? ""));

async function boundedDavText(response: Response, maxBytes: number, code: string, signal?: AbortSignal): Promise<string> {
  const invalid = () => new AppError(502, code, "Dosya servisi yanıtı sınırlar içinde tam olarak doğrulanamadı.");
  if (!response.body) throw invalid();
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let bytes = 0;
  const abort = () => { void reader.cancel(signal?.reason).catch(() => undefined); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    while (true) {
      signal?.throwIfAborted(); const item = await reader.read(); if (item.done) break;
      bytes += item.value.length; if (bytes > maxBytes) throw invalid(); chunks.push(item.value);
    }
    signal?.throwIfAborted();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    if (/<!DOCTYPE|<!ENTITY/i.test(text) || XMLValidator.validate(text) !== true) throw invalid();
    return text;
  } catch (error) { if (signal?.aborted || error instanceof AppError) throw error; throw invalid(); }
  finally { signal?.removeEventListener("abort", abort); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

interface OcsEnvelope<T> {
  ocs: {
    meta: { status: string; statuscode: number; message?: string };
    data: T;
  };
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
});

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

export class NextcloudClient {
  private readonly baseUrl: string;
  private readonly authorization: string;
  private readonly adminAuthorization: string;

  constructor(private readonly config: AppConfig, private readonly fetcher: typeof fetch = fetch) {
    this.baseUrl = config.NEXTCLOUD_URL.replace(/\/$/, "");
    this.authorization = this.basic(config.NEXTCLOUD_SERVICE_USER, config.NEXTCLOUD_SERVICE_PASSWORD);
    this.adminAuthorization = config.NEXTCLOUD_ADMIN_USER && config.NEXTCLOUD_ADMIN_PASSWORD
      ? this.basic(config.NEXTCLOUD_ADMIN_USER, config.NEXTCLOUD_ADMIN_PASSWORD)
      : this.authorization;
  }

  private basic(user: string, password: string): string {
    return `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
  }

  private async request(
    path: string,
    init: Omit<RequestInit, "body"> & { body?: FetchBody } = {},
    admin = false,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", admin ? this.adminAuthorization : this.authorization);
    headers.set("X-Request-ID", crypto.randomUUID());

    const body = init.body instanceof Readable ? Readable.toWeb(init.body) : init.body;
    const requestInit: RequestInit & { duplex?: "half" } = {
      ...init,
      body: body as BodyInit | null | undefined,
      headers,
      redirect: "error",
    };
    if (body instanceof ReadableStream) {
      requestInit.duplex = "half";
    }

    let response: Response;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, requestInit);
    } catch (error) {
      throw new AppError(503, "NEXTCLOUD_UNAVAILABLE", "Dosya servisine şu anda ulaşılamıyor.", { cause: String(error) });
    }

    if (!response.ok) {
      const message = response.status === 507
        ? "Ortak alanda yeterli kullanılabilir alan yok."
        : response.status === 401
          ? "Dosya servisi kimlik doğrulaması başarısız."
          : response.status === 404
            ? "Dosya veya klasör bulunamadı."
            : "Dosya servisi işlemi tamamlayamadı.";
      await response.body?.cancel().catch(() => undefined);
      throw new AppError(response.status === 404 ? 404 : 502, `NEXTCLOUD_${response.status}`, message, { status: response.status });
    }
    return response;
  }

  private async ocs<T>(path: string, init: RequestInit = {}, admin = false): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("OCS-APIRequest", "true");
    headers.set("Accept", "application/json");
    const separator = path.includes("?") ? "&" : "?";
    const response = await this.request(`${path}${separator}format=json`, { ...init, headers }, admin);
    const envelope = await response.json() as OcsEnvelope<T>;
    if (!envelope.ocs || envelope.ocs.meta.statuscode >= 400) {
      throw new AppError(502, "NEXTCLOUD_OCS_ERROR", "Dosya servisi beklenmeyen bir yanıt verdi.", envelope);
    }
    return envelope.ocs.data;
  }

  private groupFolderUrl(mountPoint: string, relativePath = ""): string {
    const root = `/remote.php/dav/groupfolders/${encodeURIComponent(this.config.NEXTCLOUD_SERVICE_USER)}/${encodeDavPath(mountPoint)}`;
    const normalized = normalizeRelativePath(relativePath);
    return normalized ? `${root}/${encodeDavPath(normalized)}` : root;
  }

  private serviceFilesUrl(relativePath = ""): string {
    const root = `/remote.php/dav/files/${encodeURIComponent(this.config.NEXTCLOUD_SERVICE_USER)}`;
    const normalized = normalizeRelativePath(relativePath);
    return normalized ? `${root}/${encodeDavPath(normalized)}` : root;
  }

  async ping(): Promise<void> {
    await this.request("/status.php", { method: "GET" });
  }

  async createGroupFolder(name: string, quotaBytes: bigint): Promise<CreatedGroupFolder> {
    const data = await this.ocs<Record<string, unknown>>(
      "/index.php/apps/groupfolders/folders",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mountpoint: name, acl_default_no_permission: true }),
      },
      true,
    );
    const id = Number(data.id ?? data.folder_id);
    const mountPoint = String(data.mount_point ?? data.mountPoint ?? name);
    if (!Number.isInteger(id)) throw new AppError(502, "GROUP_FOLDER_RESPONSE_INVALID", "Ortak alan oluşturulamadı.");

    await this.configureGroupFolder(id, quotaBytes);
    return { id, mountPoint };
  }

  private async configureGroupFolder(id: number, quotaBytes: bigint, groupAlreadyAssigned = false): Promise<void> {

    if (!groupAlreadyAssigned) {
      await this.ocs(`/index.php/apps/groupfolders/folders/${id}/groups`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ group: this.config.NEXTCLOUD_SERVICE_GROUP }),
      }, true);
    }
    await this.ocs(`/index.php/apps/groupfolders/folders/${id}/quota`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quota: Number(quotaBytes) }),
    }, true);
  }

  async ensureGroupFolder(name: string, quotaBytes: bigint): Promise<CreatedGroupFolder> {
    const folders = await this.ocs<Record<string, { id?: number | string; mount_point?: string; mountPoint?: string; groups?: Record<string, number> }>>(
      "/index.php/apps/groupfolders/folders",
      {},
      true,
    );
    const existing = Object.values(folders).find((folder) => String(folder.mount_point ?? folder.mountPoint ?? "") === name);
    if (!existing) return this.createGroupFolder(name, quotaBytes);
    const id = Number(existing.id);
    if (!Number.isInteger(id)) throw new AppError(502, "GROUP_FOLDER_RESPONSE_INVALID", "Ortak alan dosya servisi kaydı doğrulanamadı.");
    await this.configureGroupFolder(id, quotaBytes, Object.hasOwn(existing.groups ?? {}, this.config.NEXTCLOUD_SERVICE_GROUP));
    return { id, mountPoint: String(existing.mount_point ?? existing.mountPoint ?? name) };
  }

  async deleteGroupFolder(folderId: number): Promise<void> {
    await this.ocs(`/index.php/apps/groupfolders/folders/${folderId}`, { method: "DELETE" }, true);
  }

  async updateGroupFolderQuota(folderId: number, quotaBytes: bigint, signal?: AbortSignal): Promise<void> {
    await this.ocs(`/index.php/apps/groupfolders/folders/${folderId}/quota`, {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quota: Number(quotaBytes) }),
    }, true);
  }

  async listFiles(mountPoint: string, relativePath = "", signal?: AbortSignal, bounds?: DavListingBounds): Promise<DavEntry[]> {
    if (bounds && (!Number.isSafeInteger(bounds.maxEntries) || bounds.maxEntries < 1 || bounds.maxEntries > 20_000 || !Number.isSafeInteger(bounds.maxResponseBytes) || bounds.maxResponseBytes < 1 || bounds.maxResponseBytes > 8 * 1024 ** 2)) throw new AppError(400, "NEXTCLOUD_LISTING_BOUNDS_INVALID", "Dosya listesi sınırları geçersiz.");
    const requestPath = this.groupFolderUrl(mountPoint, relativePath);
    const response = await this.request(requestPath, {
      method: "PROPFIND",
      signal,
      headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" },
      body: `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><d:displayname/><d:getcontentlength/><d:getcontenttype/><d:getlastmodified/><d:getetag/><d:resourcetype/><oc:fileid/><oc:permissions/></d:prop></d:propfind>`,
    });
    const parsed = xmlParser.parse(bounds ? await boundedDavText(response, bounds.maxResponseBytes, "NEXTCLOUD_LISTING_INCOMPLETE", signal) : await response.text()) as Record<string, unknown>;
    const multistatus = parsed.multistatus as { response?: unknown } | undefined;
    const responses = asArray(multistatus?.response as Record<string, unknown> | Array<Record<string, unknown>> | undefined);
    if (bounds) {
      const invalid = () => new AppError(502, "NEXTCLOUD_LISTING_INCOMPLETE", "Dosya listesi eksik, sınır aşımına uğramış veya doğrulanamıyor.");
      if (!responses.length || responses.length > bounds.maxEntries + 1) throw invalid();
      const requestUrl = new URL(`${this.baseUrl}${requestPath}`), parent = decodeURIComponent(requestUrl.pathname).replace(/\/$/, "");
      const entries: DavEntry[] = [], names = new Set<string>(); let self = false;
      for (const item of responses) {
        const successful = asArray(item.propstat as Record<string, unknown> | Array<Record<string, unknown>> | undefined).find((part) => successfulDavStatus(part.status));
        if (!successful || typeof successful.prop !== "object" || successful.prop === null || typeof item.href !== "string") throw invalid();
        const prop = successful.prop as Record<string, unknown>;
        let childPath: string, hrefUrl: URL;
        try { hrefUrl = new URL(item.href, requestUrl); childPath = decodeURIComponent(hrefUrl.pathname).replace(/\/$/, ""); } catch { throw invalid(); }
        if (hrefUrl.origin !== requestUrl.origin || hrefUrl.search || hrefUrl.hash) throw invalid();
        const isDirectory = typeof prop.resourcetype === "object" && prop.resourcetype !== null && "collection" in prop.resourcetype;
        if (childPath === parent) { if (self || !isDirectory) throw invalid(); self = true; continue; }
        if (!childPath.startsWith(`${parent}/`)) throw invalid();
        const name = childPath.slice(parent.length + 1);
        try { if (!name || name.includes("/") || normalizeRelativePath(name) !== name || (prop.displayname !== undefined && prop.displayname !== name)) throw invalid(); } catch { throw invalid(); }
        if (names.has(name)) throw invalid(); names.add(name);
        const size = String(prop.getcontentlength ?? (isDirectory ? "0" : ""));
        if (!/^\d+$/.test(size) || !Number.isSafeInteger(Number(size))) throw invalid();
        const fileId = prop.fileid === undefined ? null : String(prop.fileid);
        if (fileId !== null && !/^\d+$/.test(fileId)) throw invalid();
        entries.push({ href: item.href, path: name, name, isDirectory, size: Number(size), fileId, contentType: prop.getcontenttype ? String(prop.getcontenttype) : null, etag: prop.getetag ? String(prop.getetag).replaceAll('"', "") : null, permissions: prop.permissions ? String(prop.permissions) : null, modifiedAt: prop.getlastmodified ? String(prop.getlastmodified) : null });
      }
      if (!self || entries.length > bounds.maxEntries) throw invalid();
      return entries;
    }
    return responses.slice(1).map((item): DavEntry => {
      const propstats = asArray(item.propstat as Record<string, unknown> | Array<Record<string, unknown>> | undefined);
      const successful = propstats.find((entry) => String(entry.status ?? "").includes(" 200 ")) ?? propstats[0] ?? {};
      const prop = (successful.prop ?? {}) as Record<string, unknown>;
      const href = String(item.href ?? "");
      const decoded = decodeURIComponent(href.replace(/\/$/, ""));
      const name = String(prop.displayname ?? decoded.split("/").pop() ?? "");
      return {
        href,
        path: name,
        name,
        isDirectory: typeof prop.resourcetype === "object" && prop.resourcetype !== null && "collection" in prop.resourcetype,
        size: Number(prop.getcontentlength ?? 0),
        contentType: prop.getcontenttype ? String(prop.getcontenttype) : null,
        etag: prop.getetag ? String(prop.getetag).replaceAll('"', "") : null,
        fileId: prop.fileid ? String(prop.fileid) : null,
        permissions: prop.permissions ? String(prop.permissions) : null,
        modifiedAt: prop.getlastmodified ? String(prop.getlastmodified) : null,
      };
    });
  }

  async getStorageUsage(mountPoint: string, signal?: AbortSignal): Promise<StorageUsage> {
    const response = await this.request(this.groupFolderUrl(mountPoint), {
      method: "PROPFIND",
      signal,
      headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
      body: `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:quota-used-bytes/><d:quota-available-bytes/></d:prop></d:propfind>`,
    });
    const parsed = xmlParser.parse(await boundedDavText(response, 64 * 1024, "NEXTCLOUD_USAGE_INVALID", signal)) as Record<string, unknown>;
    const multistatus = parsed.multistatus as { response?: Record<string, unknown> } | undefined;
    const item = (asArray(multistatus?.response)[0] ?? {}) as Record<string, unknown>;
    const propstats = asArray(item.propstat as Record<string, unknown> | Array<Record<string, unknown>> | undefined);
    const successful = propstats.find((entry) => successfulDavStatus(entry.status));
    if (!successful) throw new AppError(502, "NEXTCLOUD_USAGE_INVALID", "Ortak alanın depolama kullanımı doğrulanamadı.");
    const prop = (successful.prop ?? {}) as Record<string, unknown>;
    const used = String(prop["quota-used-bytes"] ?? ""), available = String(prop["quota-available-bytes"] ?? "");
    if (!/^\d+$/.test(used)) throw new AppError(502, "NEXTCLOUD_USAGE_INVALID", "Ortak alanın depolama kullanımı doğrulanamadı.");
    return { usedBytes: BigInt(used), availableBytes: /^\d+$/.test(available) ? BigInt(available) : null };
  }

  async createFolder(mountPoint: string, relativePath: string): Promise<void> {
    await this.request(this.groupFolderUrl(mountPoint, relativePath), { method: "MKCOL" });
  }

  /** Klasör yoksa oluşturur; Nextcloud mevcut klasör için 405 döndürdüğünden bu durum başarı sayılır. */
  async ensureFolder(mountPoint: string, relativePath: string, signal?: AbortSignal): Promise<void> {
    try {
      await this.request(this.groupFolderUrl(mountPoint, relativePath), { method: "MKCOL", signal });
    } catch (error) {
      if (error instanceof AppError && error.code === "NEXTCLOUD_405") return;
      throw error;
    }
  }

  /** Bellekteki küçük/orta boy içeriği tek PUT ile ortak alan klasörüne yazar (Belge Merkezi sürüm dosyaları). */
  async putFile(mountPoint: string, relativePath: string, body: Buffer, contentType: string, signal?: AbortSignal): Promise<void> {
    // Reuse the existing streaming request primitive. Buffer subarrays preserve the already-validated
    // bytes without allocating another file-sized Uint8Array and fetch BodyInit copy. Object mode
    // keeps Uint8Array views intact across Readable.toWeb; one 64 KiB chunk bounds its queue.
    const stream = Readable.from((function* () {
      for (let offset = 0; offset < body.length; offset += 64 * 1024) {
        yield new Uint8Array(body.buffer, body.byteOffset + offset, Math.min(64 * 1024, body.length - offset));
      }
    })(), { objectMode: true, highWaterMark: 1 });
    try {
      await this.request(this.groupFolderUrl(mountPoint, relativePath), {
        method: "PUT",
        signal,
        headers: { "Content-Length": String(body.byteLength), "Content-Type": contentType },
        body: stream,
      });
    } finally { stream.destroy(); }
  }

  /** Aynı servis hesabının eriştiği iki Team Folder arasında öğe taşır (belge kabul yönlendirmesi). */
  async moveBetweenMounts(sourceMountPoint: string, sourcePath: string, destinationMountPoint: string, destinationPath: string, signal?: AbortSignal): Promise<void> {
    await this.request(this.groupFolderUrl(sourceMountPoint, sourcePath), {
      method: "MOVE",
      signal,
      headers: {
        Destination: `${this.baseUrl}${this.groupFolderUrl(destinationMountPoint, destinationPath)}`,
        Overwrite: "F",
      },
    });
  }

  async move(mountPoint: string, sourcePath: string, destinationPath: string, overwrite = false): Promise<void> {
    await this.request(this.groupFolderUrl(mountPoint, sourcePath), {
      method: "MOVE",
      headers: {
        Destination: `${this.baseUrl}${this.groupFolderUrl(mountPoint, destinationPath)}`,
        Overwrite: overwrite ? "T" : "F",
      },
    });
  }

  async delete(mountPoint: string, relativePath: string, signal?: AbortSignal): Promise<void> {
    await this.request(this.groupFolderUrl(mountPoint, relativePath), { method: "DELETE", signal });
  }

  async downloadFile(mountPoint: string, relativePath: string, signal?: AbortSignal): Promise<Response> {
    return this.request(this.groupFolderUrl(mountPoint, relativePath), { method: "GET", signal });
  }

  async createUpload(uploadId: string, mountPoint: string, targetPath: string): Promise<void> {
    await this.request(`/remote.php/dav/uploads/${encodeURIComponent(this.config.NEXTCLOUD_SERVICE_USER)}/${encodeURIComponent(uploadId)}`, {
      method: "MKCOL",
      headers: { Destination: `${this.baseUrl}${this.groupFolderUrl(mountPoint, targetPath)}` },
    });
  }

  async putUploadChunk(
    uploadId: string,
    index: number,
    totalLength: bigint,
    mountPoint: string,
    targetPath: string,
    body: FetchBody,
    contentLength: number,
  ): Promise<void> {
    const chunkName = index.toString().padStart(5, "0");
    await this.request(`/remote.php/dav/uploads/${encodeURIComponent(this.config.NEXTCLOUD_SERVICE_USER)}/${encodeURIComponent(uploadId)}/${chunkName}`, {
      method: "PUT",
      headers: {
        Destination: `${this.baseUrl}${this.groupFolderUrl(mountPoint, targetPath)}`,
        "OC-Total-Length": totalLength.toString(),
        "Content-Length": String(contentLength),
        "Content-Type": "application/octet-stream",
      },
      body,
    });
  }

  async finishUpload(
    uploadId: string,
    totalLength: bigint,
    mountPoint: string,
    targetPath: string,
    lastModified: bigint,
    overwrite = false,
  ): Promise<void> {
    await this.request(`/remote.php/dav/uploads/${encodeURIComponent(this.config.NEXTCLOUD_SERVICE_USER)}/${encodeURIComponent(uploadId)}/.file`, {
      method: "MOVE",
      headers: {
        Destination: `${this.baseUrl}${this.groupFolderUrl(mountPoint, targetPath)}`,
        "OC-Total-Length": totalLength.toString(),
        "X-OC-Mtime": Math.floor(Number(lastModified) / 1000).toString(),
        Overwrite: overwrite ? "T" : "F",
      },
    });
  }

  async abortUpload(uploadId: string): Promise<void> {
    await this.request(`/remote.php/dav/uploads/${encodeURIComponent(this.config.NEXTCLOUD_SERVICE_USER)}/${encodeURIComponent(uploadId)}`, {
      method: "DELETE",
    });
  }

  async ensureServiceFolder(relativePath: string, signal?: AbortSignal): Promise<void> {
    try {
      await this.request(this.serviceFilesUrl(relativePath), { method: "MKCOL", signal });
    } catch (error) {
      if (error instanceof AppError && error.code === "NEXTCLOUD_405") return;
      throw error;
    }
  }

  async uploadServiceFile(relativePath: string, body: Readable, contentLength: number, signal?: AbortSignal, overwrite = true): Promise<void> {
    await this.request(this.serviceFilesUrl(relativePath), {
      method: "PUT",
      signal,
      headers: {
        "Content-Length": String(contentLength),
        "Content-Type": "application/zip",
        ...(!overwrite ? { "If-None-Match": "*" } : {}),
      },
      body,
    });
  }

  async downloadServiceFile(relativePath: string, signal?: AbortSignal, ifMatch?: string): Promise<Response> {
    return this.request(this.serviceFilesUrl(relativePath), { method: "GET", signal, headers: ifMatch ? { "If-Match": ifMatch } : undefined });
  }

  async deleteServiceFile(relativePath: string, signal?: AbortSignal, ifMatch?: string): Promise<void> {
    await this.request(this.serviceFilesUrl(relativePath), { method: "DELETE", signal, headers: ifMatch ? { "If-Match": ifMatch } : undefined });
  }

  private async serviceProperties(relativePath: string, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const response = await this.request(this.serviceFilesUrl(relativePath), { method: "PROPFIND", signal,
      headers: { Depth: "0", "Content-Type": "application/xml; charset=utf-8" },
      body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:getetag/><d:resourcetype/><d:quota-used-bytes/><d:quota-available-bytes/></d:prop></d:propfind>' });
    const parsed = xmlParser.parse(await boundedDavText(response, 64 * 1024, "ARCHIVE_PROVIDER_EVIDENCE_INVALID", signal)) as { multistatus?: { response?: Record<string, unknown> } };
    const item = (asArray(parsed.multistatus?.response)[0] ?? {}) as Record<string, unknown>;
    const successful = asArray(item.propstat as Record<string, unknown> | Array<Record<string, unknown>> | undefined).find((part) => successfulDavStatus(part.status));
    if (!successful) throw new AppError(502, "ARCHIVE_PROVIDER_EVIDENCE_INVALID", "Arşiv depolama kanıtı dosya servisinden doğrulanamadı.");
    return (successful.prop ?? {}) as Record<string, unknown>;
  }

  async getServiceStorageUsage(signal?: AbortSignal): Promise<StorageUsage> {
    const prop = await this.serviceProperties("", signal), used = String(prop["quota-used-bytes"] ?? "");
    if (!/^\d+$/.test(used)) throw new AppError(503, "ARCHIVE_SERVICE_CAPACITY_UNKNOWN", "Arşiv servis hesabının depolama kullanımı doğrulanamadı.");
    const available = String(prop["quota-available-bytes"] ?? "");
    return { usedBytes: BigInt(used), availableBytes: /^\d+$/.test(available) ? BigInt(available) : null };
  }

  async getServiceFileInfo(relativePath: string, signal?: AbortSignal): Promise<{ sizeBytes: bigint; etag: string }> {
    const prop = await this.serviceProperties(relativePath, signal), size = String(prop.getcontentlength ?? ""), etag = String(prop.getetag ?? "");
    if (!/^\d+$/.test(size) || !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag) || etag.length > 255 || (typeof prop.resourcetype === "object" && prop.resourcetype !== null && "collection" in prop.resourcetype)) throw new AppError(409, "ARCHIVE_PROVIDER_EVIDENCE_INVALID", "Arşiv dosyasının boyut/ETag kanıtı doğrulanamadı.");
    return { sizeBytes: BigInt(size), etag };
  }

  async createPublicShare(options: {
    mountPoint: string;
    path: string;
    password?: string;
    expiresOn?: string;
    allowUpload: boolean;
    allowDownload: boolean;
  }): Promise<CreatedShare> {
    const form = new URLSearchParams({
      path: `/${options.mountPoint}/${normalizeRelativePath(options.path)}`.replace(/\/$/, ""),
      shareType: "3",
      permissions: options.allowUpload ? "5" : "1",
      publicUpload: options.allowUpload ? "true" : "false",
      attributes: JSON.stringify([{ scope: "permissions", key: "download", value: options.allowDownload }]),
    });
    if (options.password) form.set("password", options.password);
    if (options.expiresOn) form.set("expireDate", options.expiresOn);

    const data = await this.ocs<Record<string, unknown>>("/ocs/v2.php/apps/files_sharing/api/v1/shares", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
    });
    return { id: Number(data.id), token: String(data.token ?? ""), url: String(data.url ?? "") };
  }

  async revokePublicShare(shareId: number): Promise<void> {
    await this.ocs(`/ocs/v2.php/apps/files_sharing/api/v1/shares/${shareId}`, { method: "DELETE" });
  }
}
