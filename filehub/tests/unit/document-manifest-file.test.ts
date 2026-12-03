import assert from "node:assert/strict";
import { readFile, stat, mkdtemp, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fork } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { createManifestFile, removeOrphanedManifests } from "../../server/dms/manifest-file.js";

test("manifest spool is private, writes complete UTF-8 chunks and removes its exact temporary directory", async () => {
  const file = await createManifestFile();
  try {
    if (process.platform !== "win32") { assert.equal((await stat(file.path)).mode & 0o777, 0o600); assert.equal((await stat(dirname(file.path))).mode & 0o777, 0o700); }
    await file.append('{"title":'); await file.append(JSON.stringify("İstanbul 你好")); await file.append("}");
    await file.finish();
    assert.deepEqual(JSON.parse(await readFile(file.path, "utf8")), { title: "İstanbul 你好" });
    const chunks: Buffer[] = []; for await (const chunk of file.stream()) chunks.push(chunk);
    assert.equal(Buffer.concat(chunks).length, file.bytes);
  } finally { await file.dispose(); await file.dispose(); }
  await assert.rejects(stat(dirname(file.path)), { code: "ENOENT" });
});
test("manifest orphan recovery preserves live/unmarked directories and removes only a marked dead process artifact", { skip: !process.getuid, timeout: 10000 }, async () => {
  const child = fork(new URL("../fixtures/manifest-spool-child.ts", import.meta.url), [], { execArgv: ["--import", "tsx"], stdio: ["ignore", "ignore", "pipe", "ipc"] });
  const exited = once(child, "exit");
  let directory: string | undefined; let unmarked: string | undefined;
  try {
    const [message] = await once(child, "message") as [{ path: string }]; directory = dirname(message.path);
    await removeOrphanedManifests(); assert.ok((await stat(message.path)).isFile(), "A live exporter must survive another API startup.");
    unmarked = await mkdtemp(join(tmpdir(), `filehub-dms-manifest-${child.pid}-`));
    child.kill("SIGKILL"); await exited;
    assert.ok(await removeOrphanedManifests() >= 1);
    await assert.rejects(stat(directory), { code: "ENOENT" });
    assert.ok((await stat(unmarked)).isDirectory(), "A matching name without the ownership marker is never sufficient for removal.");
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill("SIGKILL"); await exited; }
    if (directory) await rm(directory, { recursive: true, force: true });
    if (unmarked) await rm(unmarked, { recursive: true, force: true });
  }
});
test("manifest spool refuses byte overflow and cancellation rather than returning a truncated valid manifest", async () => {
  const controller = new AbortController(); const file = await createManifestFile(controller.signal, 8);
  try {
    await file.append("İİİİ"); assert.equal(file.bytes, 8);
    await assert.rejects(file.append("x"), { code: "DOCUMENT_EXPORT_TOO_LARGE" });
    controller.abort(); await assert.rejects(file.append(""), { code: "DOCUMENT_EXPORT_CANCELLED" });
    await assert.rejects(file.finish(), { code: "DOCUMENT_EXPORT_CANCELLED" });
  } finally { await file.dispose(); }
  await assert.rejects(createManifestFile(controller.signal), { code: "DOCUMENT_EXPORT_CANCELLED" });
});
