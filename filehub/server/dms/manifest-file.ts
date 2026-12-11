import { createReadStream } from "node:fs";
import { chmod, lstat, mkdtemp, open, readFile, readdir, rm, statfs, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppError } from "../lib/errors.js";

export const manifestLimits = { fileBytes: 512 * 1024 * 1024, batchRows: 256, concurrency: 2, timeoutMs: 60_000, lifetimeMs: 300_000 } as const;
export function manifestCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new AppError(499, "DOCUMENT_EXPORT_CANCELLED", "Envanter isteği iptal edildi.");
}
export const manifestTooLarge = () => new AppError(413, "DOCUMENT_EXPORT_TOO_LARGE", "Envanter güvenli dışa aktarım boyutu sınırını aşıyor. Hiçbir eksik envanter indirilmedi.");

/** Only this application's marked, same-uid dead-process directories; never follow symlinks or sweep tmp broadly. */
export async function removeOrphanedManifests() {
  if (!process.getuid) return 0;
  const root = tmpdir(); let removed = 0;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const match = /^filehub-dms-manifest-(\d+)-[A-Za-z0-9]{6}$/.exec(entry.name);
    if (!match || !entry.isDirectory()) continue;
    const pid = Number(match[1]); if (!Number.isSafeInteger(pid) || pid <= 0) continue;
    try { process.kill(pid, 0); continue; } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue; }
    const directory = join(root, entry.name);
    try {
      const info = await lstat(directory);
      if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700) continue;
      const names = await readdir(directory); if (names.some((name) => !["owner.json", "manifest.json"].includes(name))) continue;
      const marker = join(directory, "owner.json"); const markerStat = await lstat(marker);
      if (!markerStat.isFile() || markerStat.uid !== process.getuid() || markerStat.size > 256) continue;
      const owner = JSON.parse(await readFile(marker, "utf8"));
      if (!owner || typeof owner !== "object" || owner.format !== "filehub-dms-manifest-v1" || owner.pid !== pid || owner.uid !== process.getuid()) continue;
      await rm(directory, { recursive: true, force: true }); removed++;
    } catch (error) { if (!(error instanceof SyntaxError) && (error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return removed;
}

/** One private, complete artifact; never serve a partial inventory or silently truncate it. */
export async function createManifestFile(signal?: AbortSignal, limit: number = manifestLimits.fileBytes) {
  manifestCancelled(signal);
  const directory = await mkdtemp(join(tmpdir(), `filehub-dms-manifest-${process.pid}-`));
  const path = join(directory, "manifest.json");
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  let bytes = 0; let checkedAt = -1024 * 1024; let disposal: Promise<void> | undefined;
  const dispose = () => disposal ??= (async () => {
    await handle?.close(); handle = null;
    await rm(directory, { recursive: true, force: true });
  })();
  try {
    await chmod(directory, 0o700);
    await writeFile(join(directory, "owner.json"), JSON.stringify({ format: "filehub-dms-manifest-v1", pid: process.pid, uid: process.getuid?.() }), { mode: 0o600, flag: "wx" });
    handle = await open(path, "wx", 0o600);
    return {
      path,
      get bytes() { return bytes; },
      async append(value: string | Uint8Array) {
        manifestCancelled(signal);
        const buffer = typeof value === "string" ? Buffer.from(value) : value;
        if (bytes + buffer.length > limit) throw manifestTooLarge();
        if (bytes - checkedAt >= 1024 * 1024) {
          const disk = await statfs(directory, { bigint: true });
          if (disk.bavail * disk.bsize < BigInt(buffer.length + 64 * 1024 * 1024)) throw new AppError(507, "DOCUMENT_EXPORT_DISK_FULL", "Envanter için güvenli geçici disk alanı yok.");
          checkedAt = bytes;
        }
        if (!handle) throw new Error("Manifest file is closed");
        await handle.writeFile(buffer); bytes += buffer.length;
      },
      async finish() { manifestCancelled(signal); await handle?.close(); handle = null; },
      stream: () => createReadStream(path, { highWaterMark: 64 * 1024 }),
      dispose,
    };
  } catch (error) { await dispose(); throw error; }
}
