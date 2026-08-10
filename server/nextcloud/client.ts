import { XMLParser } from "fast-xml-parser";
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
      const bodyText = (await response.text()).slice(0, 800);
      throw new AppError(response.status >= 500 ? 502 : response.status, `NEXTCLOUD_${response.status}`, message, {
        status: response.status,
        response: bodyText,
      });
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

    await this.ocs(`/index.php/apps/groupfolders/folders/${id}/quota`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quota: Number(quotaBytes) }),
    }, true);
    return { id, mountPoint };
  }

  async deleteGroupFolder(folderId: number): Promise<void> {
    await this.ocs(`/index.php/apps/groupfolders/folders/${folderId}`, { method: "DELETE" }, true);
  }

  async listFiles(mountPoint: string, relativePath = ""): Promise<DavEntry[]> {
    const requestPath = this.groupFolderUrl(mountPoint, relativePath);
    const response = await this.request(requestPath, {
      method: "PROPFIND",
      headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" },
      body: `<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:prop><d:displayname/><d:getcontentlength/><d:getcontenttype/><d:getlastmodified/><d:getetag/><d:resourcetype/><oc:fileid/><oc:permissions/></d:prop></d:propfind>`,
    });
    const parsed = xmlParser.parse(await response.text()) as Record<string, unknown>;
    const multistatus = parsed.multistatus as { response?: unknown } | undefined;
    const responses = asArray(multistatus?.response as Record<string, unknown> | Array<Record<string, unknown>> | undefined);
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

  async createFolder(mountPoint: string, relativePath: string): Promise<void> {
    await this.request(this.groupFolderUrl(mountPoint, relativePath), { method: "MKCOL" });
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

  async delete(mountPoint: string, relativePath: string): Promise<void> {
    await this.request(this.groupFolderUrl(mountPoint, relativePath), { method: "DELETE" });
  }

  async downloadFile(mountPoint: string, relativePath: string): Promise<Response> {
    return this.request(this.groupFolderUrl(mountPoint, relativePath), { method: "GET" });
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
}
