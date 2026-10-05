import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Nextcloud test çifti. Portalın kullandığı yüzeyleri (status, Group Folders OCS API, WebDAV groupfolders/files,
 * Chunked Upload v2, OCS Share API) bellekte taklit eder. Yalnız yerel geliştirme ve testler içindir; üretim
 * Nextcloud'un yerini almaz. Davranış, NextcloudClient'ın beklediği durum kodlarına göre modellenmiştir:
 * MKCOL mevcut klasörde 405, eksik üst klasörde 409; MOVE Overwrite=F çakışmasında 412; kota aşımında 507.
 * `statePath` verilirse durum (klasör kimlikleri dahil) diske yazılır; böylece yeniden başlatmalar arasında
 * portal veritabanındaki Nextcloud referansları geçerli kalır.
 */

type FileNode = { kind: "file"; id: number; content: Buffer; contentType: string; modified: Date };
type DirNode = { kind: "dir"; id: number; modified: Date; children: Map<string, Node> };
type Node = FileNode | DirNode;
type GroupFolder = { id: number; mountPoint: string; groups: Record<string, number>; quota: number };
type Share = { id: number; token: string; path: string; permissions: number; password: boolean; expireDate: string | null };

type SerializedNode =
  | { kind: "file"; id: number; content: string; contentType: string; modified: string }
  | { kind: "dir"; id: number; modified: string; children: Record<string, SerializedNode> };
type SerializedState = {
  nextId: number;
  nextFolderId: number;
  nextShareId: number;
  groupRoot: SerializedNode;
  filesRoot: SerializedNode;
  folders: GroupFolder[];
  shares: Share[];
  uploads: Record<string, Record<string, string>>;
};

export type FakeNextcloud = {
  url: string;
  port: number;
  close(): Promise<void>;
  reset(): void;
  groupFolders(): GroupFolder[];
  shares(): Share[];
  readGroupFile(mountPoint: string, relativePath: string): Buffer | null;
  listGroupDirectory(mountPoint: string, relativePath: string): string[] | null;
  readServiceFile(relativePath: string): Buffer | null;
};

export type FakeNextcloudOptions = { port?: number; serviceUser?: string; statePath?: string; firstGroupFolderId?: number; serviceQuotaBytes?: number };

function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function encodePath(segments: string[]): string {
  return segments.map(encodeURIComponent).join("/");
}

function etagOf(node: Node): string {
  const hash = createHash("sha1").update(String(node.id)).update(String(node.modified.getTime()));
  if (node.kind === "file") hash.update(node.content);
  return hash.digest("hex").slice(0, 32);
}

function readBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function serializeNode(node: Node): SerializedNode {
  if (node.kind === "file") return { kind: "file", id: node.id, content: node.content.toString("base64"), contentType: node.contentType, modified: node.modified.toISOString() };
  return { kind: "dir", id: node.id, modified: node.modified.toISOString(), children: Object.fromEntries([...node.children].map(([name, child]) => [name, serializeNode(child)])) };
}

function deserializeNode(node: SerializedNode): Node {
  if (node.kind === "file") return { kind: "file", id: node.id, content: Buffer.from(node.content, "base64"), contentType: node.contentType, modified: new Date(node.modified) };
  return { kind: "dir", id: node.id, modified: new Date(node.modified), children: new Map(Object.entries(node.children).map(([name, child]) => [name, deserializeNode(child)])) };
}

class Store {
  nextId = 100;
  nextFolderId = 1;
  nextShareId = 1;
  groupRoot: DirNode = this.directory();
  filesRoot: DirNode = this.directory();
  uploads = new Map<string, Map<string, Buffer>>();
  folders = new Map<number, GroupFolder>();
  shares = new Map<number, Share>();

  directory(): DirNode {
    return { kind: "dir", id: this.nextId++, modified: new Date(), children: new Map() };
  }

  file(content: Buffer, contentType: string): FileNode {
    return { kind: "file", id: this.nextId++, content, contentType, modified: new Date() };
  }

  createGroupFolder(mountPoint: string): GroupFolder {
    const folder: GroupFolder = { id: this.nextFolderId++, mountPoint, groups: {}, quota: -3 };
    this.folders.set(folder.id, folder);
    if (!this.groupRoot.children.has(mountPoint)) this.groupRoot.children.set(mountPoint, this.directory());
    return folder;
  }

  createShare(input: Omit<Share, "id" | "token">): Share {
    const share: Share = { ...input, id: this.nextShareId++, token: randomUUID().replaceAll("-", "").slice(0, 15) };
    this.shares.set(share.id, share);
    return share;
  }

  resolve(root: DirNode, segments: string[]): { node: Node | null; parent: DirNode | null; name: string } {
    let current: Node = root;
    let parent: DirNode | null = null;
    for (const segment of segments) {
      if (current.kind !== "dir") return { node: null, parent: null, name: segment };
      parent = current;
      const next = current.children.get(segment);
      if (!next) return { node: null, parent: segments.at(-1) === segment ? parent : null, name: segment };
      current = next;
    }
    return { node: current, parent, name: segments.at(-1) ?? "" };
  }

  usage(node: Node): number {
    if (node.kind === "file") return node.content.length;
    let total = 0;
    for (const child of node.children.values()) total += this.usage(child);
    return total;
  }

  quotaFor(mountPoint: string): number {
    for (const folder of this.folders.values()) if (folder.mountPoint === mountPoint) return folder.quota;
    return -3;
  }

  serialize(): SerializedState {
    return {
      nextId: this.nextId,
      nextFolderId: this.nextFolderId,
      nextShareId: this.nextShareId,
      groupRoot: serializeNode(this.groupRoot),
      filesRoot: serializeNode(this.filesRoot),
      folders: [...this.folders.values()],
      shares: [...this.shares.values()],
      uploads: Object.fromEntries([...this.uploads].map(([id, chunks]) => [id, Object.fromEntries([...chunks].map(([name, chunk]) => [name, chunk.toString("base64")]))])),
    };
  }

  static restore(state: SerializedState): Store {
    const store = new Store();
    store.nextId = state.nextId;
    store.nextFolderId = state.nextFolderId;
    store.nextShareId = state.nextShareId;
    store.groupRoot = deserializeNode(state.groupRoot) as DirNode;
    store.filesRoot = deserializeNode(state.filesRoot) as DirNode;
    store.folders = new Map(state.folders.map((folder) => [folder.id, folder]));
    store.shares = new Map(state.shares.map((share) => [share.id, share]));
    store.uploads = new Map(Object.entries(state.uploads).map(([id, chunks]) => [id, new Map(Object.entries(chunks).map(([name, chunk]) => [name, Buffer.from(chunk, "base64")]))]));
    return store;
  }
}

type DavTarget = { root: DirNode; segments: string[]; mountPoint: string | null; prefix: string };

export async function startFakeNextcloud(options: FakeNextcloudOptions = {}): Promise<FakeNextcloud> {
  const serviceUser = options.serviceUser ?? "fileportal-service";
  const statePath = options.statePath ? path.resolve(options.statePath) : null;
  let store = statePath && existsSync(statePath) ? Store.restore(JSON.parse(readFileSync(statePath, "utf8")) as SerializedState) : new Store();
  // Independent test instances can share a DB without colliding with its unique Nextcloud folder IDs.
  if (!statePath && options.firstGroupFolderId !== undefined) {
    if (!Number.isSafeInteger(options.firstGroupFolderId) || options.firstGroupFolderId < 1) throw new Error("Invalid fake group folder ID start");
    store.nextFolderId = options.firstGroupFolderId;
  }
  let saveTimer: NodeJS.Timeout | null = null;
  const persist = () => {
    if (!statePath) return;
    mkdirSync(path.dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify(store.serialize()));
  };
  const scheduleSave = () => {
    if (!statePath) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(persist, 150);
  };
  const base = () => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const davTarget = (segments: string[]): DavTarget | null => {
    // segments: ["remote.php", "dav", <area>, <user>, ...rest]
    if (segments.length < 4 || segments[0] !== "remote.php" || segments[1] !== "dav") return null;
    const area = segments[2];
    const rest = segments.slice(4);
    if (area === "groupfolders") return { root: store.groupRoot, segments: rest, mountPoint: rest[0] ?? null, prefix: `/remote.php/dav/groupfolders/${encodeURIComponent(serviceUser)}` };
    if (area === "files") return { root: store.filesRoot, segments: rest, mountPoint: null, prefix: `/remote.php/dav/files/${encodeURIComponent(serviceUser)}` };
    return null;
  };

  const propfindEntry = (target: DavTarget, segments: string[], node: Node): string => {
    const href = `${target.prefix}/${encodePath(segments)}${node.kind === "dir" ? "/" : ""}`;
    const name = segments.at(-1) ?? "";
    const quotaParts = node.kind === "dir" && (target.mountPoint || target.root === store.filesRoot)
      ? (() => {
          const quota = target.mountPoint ? store.quotaFor(target.mountPoint) : options.serviceQuotaBytes ?? 1024 ** 4;
          const used = target.mountPoint ? store.usage(store.resolve(store.groupRoot, [target.mountPoint]).node ?? node) : store.usage(store.filesRoot);
          return `<d:quota-used-bytes>${used}</d:quota-used-bytes><d:quota-available-bytes>${quota > 0 ? Math.max(0, quota - used) : -3}</d:quota-available-bytes>`;
        })()
      : "";
    const props = node.kind === "dir"
      ? `<d:displayname>${xmlEscape(name)}</d:displayname><d:getlastmodified>${node.modified.toUTCString()}</d:getlastmodified><d:getetag>&quot;${etagOf(node)}&quot;</d:getetag><d:resourcetype><d:collection/></d:resourcetype><oc:fileid>${node.id}</oc:fileid><oc:permissions>RGDNVCK</oc:permissions>${quotaParts}`
      : `<d:displayname>${xmlEscape(name)}</d:displayname><d:getcontentlength>${node.content.length}</d:getcontentlength><d:getcontenttype>${xmlEscape(node.contentType)}</d:getcontenttype><d:getlastmodified>${node.modified.toUTCString()}</d:getlastmodified><d:getetag>&quot;${etagOf(node)}&quot;</d:getetag><d:resourcetype/><oc:fileid>${node.id}</oc:fileid><oc:permissions>RGDNVW</oc:permissions>`;
    return `<d:response><d:href>${xmlEscape(href)}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  };

  const ocs = (response: ServerResponse, statuscode: number, data: unknown, message = "OK") => {
    response.writeHead(statuscode >= 400 ? statuscode : 200, { "Content-Type": "application/json; charset=utf-8" });
    response.end(JSON.stringify({ ocs: { meta: { status: statuscode >= 400 ? "failure" : "ok", statuscode, message }, data } }));
  };

  const plain = (response: ServerResponse, status: number, body = "") => {
    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    response.end(body);
  };

  const parseDestination = (header: string | undefined): DavTarget | null => {
    if (!header) return null;
    try {
      const url = new URL(header, base());
      return davTarget(url.pathname.split("/").filter(Boolean).map(decodeURIComponent));
    } catch {
      return null;
    }
  };

  const putFile = (target: DavTarget, content: Buffer, contentType: string, overwrite: boolean): number => {
    const { node, parent, name } = store.resolve(target.root, target.segments);
    if (!parent) return 409;
    if (node?.kind === "dir") return 409;
    if (node && !overwrite) return 412;
    if (target.mountPoint) {
      const quota = store.quotaFor(target.mountPoint);
      const mount = store.resolve(store.groupRoot, [target.mountPoint]).node;
      const used = mount ? store.usage(mount) - (node?.kind === "file" ? node.content.length : 0) : 0;
      if (quota > 0 && used + content.length > quota) return 507;
    }
    parent.children.set(name, store.file(content, contentType));
    parent.modified = new Date();
    return node ? 204 : 201;
  };

  const handleDav = async (request: IncomingMessage, response: ServerResponse, target: DavTarget) => {
    const method = request.method ?? "GET";
    const { node, parent, name } = store.resolve(target.root, target.segments);
    if (method === "PROPFIND") {
      if (!node) return plain(response, 404, "Not Found");
      const depth = request.headers.depth === "0" ? 0 : 1;
      const entries = [propfindEntry(target, target.segments, node)];
      if (depth === 1 && node.kind === "dir") {
        for (const [childName, child] of node.children) entries.push(propfindEntry(target, [...target.segments, childName], child));
      }
      response.writeHead(207, { "Content-Type": "application/xml; charset=utf-8" });
      response.end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">${entries.join("")}</d:multistatus>`);
      return;
    }
    if (method === "MKCOL") {
      if (node) return plain(response, 405, "Method Not Allowed");
      if (!parent) return plain(response, 409, "Conflict");
      parent.children.set(name, store.directory());
      scheduleSave();
      return plain(response, 201, "Created");
    }
    if (method === "PUT") {
      const content = await readBody(request);
      if (!target.mountPoint && options.serviceQuotaBytes && store.usage(store.filesRoot) - (node?.kind === "file" ? node.content.length : 0) + content.length > options.serviceQuotaBytes) return plain(response, 507, "Quota exceeded");
      const status = putFile(target, content, request.headers["content-type"]?.split(";")[0] ?? "application/octet-stream", request.headers["if-none-match"] !== "*");
      scheduleSave();
      return plain(response, status, status >= 400 ? "Failed" : "OK");
    }
    if (method === "GET") {
      if (!node) return plain(response, 404, "Not Found");
      if (node.kind === "dir") return plain(response, 405, "Method Not Allowed");
      if (request.headers["if-match"] && request.headers["if-match"] !== `"${etagOf(node)}"`) return plain(response, 412, "Changed");
      response.writeHead(200, { "Content-Type": node.contentType, "Content-Length": String(node.content.length), ETag: `"${etagOf(node)}"` });
      response.end(node.content);
      return;
    }
    if (method === "DELETE") {
      if (!node || !parent) return plain(response, 404, "Not Found");
      if (request.headers["if-match"] && request.headers["if-match"] !== `"${etagOf(node)}"`) return plain(response, 412, "Changed");
      parent.children.delete(name);
      scheduleSave();
      return plain(response, 204);
    }
    if (method === "MOVE") {
      if (!node || !parent) return plain(response, 404, "Not Found");
      const destination = parseDestination(request.headers.destination as string | undefined);
      if (!destination) return plain(response, 400, "Bad Destination");
      const overwrite = String(request.headers.overwrite ?? "T").toUpperCase() !== "F";
      const resolved = store.resolve(destination.root, destination.segments);
      if (!resolved.parent) return plain(response, 409, "Conflict");
      if (resolved.node && !overwrite) return plain(response, 412, "Precondition Failed");
      parent.children.delete(name);
      resolved.parent.children.set(resolved.name, node);
      node.modified = new Date();
      scheduleSave();
      return plain(response, resolved.node ? 204 : 201);
    }
    return plain(response, 405, "Method Not Allowed");
  };

  const handleUpload = async (request: IncomingMessage, response: ServerResponse, segments: string[]) => {
    // segments: ["remote.php","dav","uploads",<user>,<uploadId>,<chunk|.file>?]
    const uploadId = segments[4];
    const part = segments[5];
    const method = request.method ?? "GET";
    if (!uploadId) return plain(response, 404, "Not Found");
    if (method === "MKCOL" && !part) {
      if (store.uploads.has(uploadId)) return plain(response, 405, "Method Not Allowed");
      store.uploads.set(uploadId, new Map());
      scheduleSave();
      return plain(response, 201, "Created");
    }
    const upload = store.uploads.get(uploadId);
    if (!upload) return plain(response, 404, "Not Found");
    if (method === "PUT" && part && part !== ".file") {
      upload.set(part, await readBody(request));
      scheduleSave();
      return plain(response, 201, "Created");
    }
    if (method === "MOVE" && part === ".file") {
      const destination = parseDestination(request.headers.destination as string | undefined);
      if (!destination) return plain(response, 400, "Bad Destination");
      const assembled = Buffer.concat([...upload.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, chunk]) => chunk));
      const declared = request.headers["oc-total-length"];
      if (declared && Number(declared) !== assembled.length) return plain(response, 400, "OC-Total-Length mismatch");
      const overwrite = String(request.headers.overwrite ?? "T").toUpperCase() !== "F";
      const status = putFile(destination, assembled, "application/octet-stream", overwrite);
      if (status < 400) store.uploads.delete(uploadId);
      scheduleSave();
      return plain(response, status, status >= 400 ? "Failed" : "OK");
    }
    if (method === "DELETE" && !part) {
      store.uploads.delete(uploadId);
      scheduleSave();
      return plain(response, 204);
    }
    return plain(response, 405, "Method Not Allowed");
  };

  const handleOcs = async (request: IncomingMessage, response: ServerResponse, segments: string[]) => {
    const method = request.method ?? "GET";
    const body = await readBody(request);
    const parseJson = () => {
      try {
        return JSON.parse(body.toString("utf8")) as Record<string, unknown>;
      } catch {
        return {};
      }
    };
    // Group Folders: /index.php/apps/groupfolders/folders[/:id[/groups|quota]]
    if (segments[0] === "index.php" && segments[2] === "groupfolders" && segments[3] === "folders") {
      const id = segments[4] ? Number(segments[4]) : null;
      const action = segments[5];
      if (method === "GET" && id === null) {
        const data: Record<string, unknown> = {};
        for (const folder of store.folders.values()) data[String(folder.id)] = { id: folder.id, mount_point: folder.mountPoint, groups: folder.groups, quota: folder.quota, size: store.usage(store.resolve(store.groupRoot, [folder.mountPoint]).node ?? store.directory()) };
        return ocs(response, 200, data);
      }
      if (method === "POST" && id === null) {
        const input = parseJson();
        const mountPoint = String(input.mountpoint ?? "").trim();
        if (!mountPoint) return ocs(response, 400, null, "mountpoint required");
        const folder = store.createGroupFolder(mountPoint);
        scheduleSave();
        return ocs(response, 200, { id: folder.id, mount_point: folder.mountPoint });
      }
      const folder = id === null ? null : store.folders.get(id);
      if (!folder) return ocs(response, 404, null, "Folder not found");
      if (method === "POST" && action === "groups") {
        const input = parseJson();
        folder.groups[String(input.group ?? "")] = 31;
        scheduleSave();
        return ocs(response, 200, { success: true });
      }
      if (method === "POST" && action === "quota") {
        const input = parseJson();
        folder.quota = Number(input.quota ?? -3);
        scheduleSave();
        return ocs(response, 200, { success: true });
      }
      if (method === "DELETE" && !action) {
        store.folders.delete(folder.id);
        store.groupRoot.children.delete(folder.mountPoint);
        scheduleSave();
        return ocs(response, 200, { success: true });
      }
      return ocs(response, 404, null, "Unknown group folder operation");
    }
    // Shares: /ocs/v2.php/apps/files_sharing/api/v1/shares[/:id]
    if (segments[0] === "ocs" && segments[3] === "files_sharing" && segments[6] === "shares") {
      if (method === "POST" && !segments[7]) {
        const form = new URLSearchParams(body.toString("utf8"));
        const share = store.createShare({
          path: form.get("path") ?? "",
          permissions: Number(form.get("permissions") ?? 1),
          password: Boolean(form.get("password")),
          expireDate: form.get("expireDate"),
        });
        scheduleSave();
        return ocs(response, 200, { id: share.id, token: share.token, url: `${base()}/s/${share.token}`, permissions: share.permissions });
      }
      if (method === "DELETE" && segments[7]) {
        if (!store.shares.delete(Number(segments[7]))) return ocs(response, 404, null, "Share not found");
        scheduleSave();
        return ocs(response, 200, []);
      }
    }
    return ocs(response, 404, null, "Not found");
  };

  const server: Server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", base());
      const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      if (url.pathname === "/status.php") {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ installed: true, maintenance: false, version: "34.0.0.0", versionstring: "34.0.0", productname: "Nextcloud (fake)" }));
        return;
      }
      if (!String(request.headers.authorization ?? "").startsWith("Basic ")) return plain(response, 401, "Unauthorized");
      if (segments[0] === "remote.php" && segments[1] === "dav" && segments[2] === "uploads") return await handleUpload(request, response, segments);
      const target = davTarget(segments);
      if (target) return await handleDav(request, response, target);
      if (segments[0] === "index.php" || segments[0] === "ocs") return await handleOcs(request, response, segments);
      return plain(response, 404, "Not Found");
    } catch (error) {
      plain(response, 500, error instanceof Error ? error.message : "Internal error");
    }
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const findGroupNode = (mountPoint: string, relativePath: string) => store.resolve(store.groupRoot, [mountPoint, ...relativePath.split("/").filter(Boolean)]).node;

  return {
    url: `http://127.0.0.1:${port}`,
    port,
    close: () => new Promise<void>((resolve, reject) => {
      if (saveTimer) clearTimeout(saveTimer);
      persist();
      server.close((error) => (error ? reject(error) : resolve()));
    }),
    reset: () => {
      store = new Store();
      persist();
    },
    groupFolders: () => [...store.folders.values()],
    shares: () => [...store.shares.values()],
    readGroupFile: (mountPoint, relativePath) => {
      const node = findGroupNode(mountPoint, relativePath);
      return node?.kind === "file" ? node.content : null;
    },
    listGroupDirectory: (mountPoint, relativePath) => {
      const node = findGroupNode(mountPoint, relativePath);
      return node?.kind === "dir" ? [...node.children.keys()] : null;
    },
    readServiceFile: (relativePath) => {
      const node = store.resolve(store.filesRoot, relativePath.split("/").filter(Boolean)).node;
      return node?.kind === "file" ? node.content : null;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argument = (name: string) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : undefined;
  };
  const port = Number(argument("--port") ?? 8081);
  const fake = await startFakeNextcloud({ port, statePath: argument("--state") });
  console.log(`Fake Nextcloud dinliyor: ${fake.url} (yalnız test/geliştirme)`);
  const shutdown = () => {
    void fake.close().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
