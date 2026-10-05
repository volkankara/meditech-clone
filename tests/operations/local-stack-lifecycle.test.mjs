import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { assertPortsAvailable } from "../../scripts/local-ports.mjs";
import { stopOwnedProcess } from "../../scripts/local-processes.mjs";

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}
function alive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error.code === "ESRCH") return false; throw error; }
}
async function eventually(check, timeout = 5000) {
  const deadline = Date.now() + timeout;
  do { if (await check()) return; await new Promise((resolve) => setTimeout(resolve, 50)); } while (Date.now() < deadline);
  assert.fail("Owned processes or listening ports survived shutdown");
}

test("local CLI closes its complete stack on repeated TERM, INT, HUP and startup cancellation; restart preserves data", { timeout: 180_000, skip: process.platform === "win32" }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "filehub-lifecycle-"));
  const ports = { pg: await freePort(), api: await freePort(), web: await freePort(), nextcloud: await freePort() };
  const checks = Object.entries(ports).map(([label, port]) => ({ label, port }));
  const env = { ...process.env, FILEHUB_LOCAL_PG_DIR: path.join(directory, "postgres"), FILEHUB_LOCAL_NEXTCLOUD_STATE_PATH: path.join(directory, "nextcloud.json"), FILEHUB_LOCAL_PG_PORT: String(ports.pg), FILEHUB_LOCAL_API_PORT: String(ports.api), FILEHUB_LOCAL_WEB_PORT: String(ports.web), FILEHUB_LOCAL_NEXTCLOUD_PORT: String(ports.nextcloud) };
  const children = [];
  try {
    for (const [index, scenario] of [
      { signal: "SIGTERM", web: true }, { signal: "SIGINT", web: false }, { signal: "SIGHUP", web: false },
      { signal: "SIGTERM", web: false, cancelAt: "postgres" }, { signal: "SIGINT", web: false, cancelAt: "nextcloud" },
      { signal: "SIGTERM", web: false },
    ].entries()) {
      const child = fork(new URL("../../scripts/local-stack.mjs", import.meta.url), ["--no-seed", ...(!scenario.web ? ["--no-web"] : [])], { env, detached: true, stdio: ["ignore", "pipe", "pipe", "ipc"] });
      const state = { child, processes: {}, output: "" };
      children.push(state);
      child.stdout.on("data", (chunk) => { state.output = (state.output + String(chunk)).slice(-8000); });
      child.stderr.on("data", (chunk) => { state.output = (state.output + String(chunk)).slice(-8000); });
      const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Startup timeout: ${state.output}`)), 60_000);
        child.once("error", reject);
        child.once("exit", () => { clearTimeout(timer); reject(new Error(`Early exit: ${state.output}`)); });
        child.on("message", (message) => {
          state.processes = { ...state.processes, ...message.processes };
          if (scenario.cancelAt ? message.stage === scenario.cancelAt : message.type === "stack-ready") { clearTimeout(timer); resolve(); }
        });
      });
      if (!scenario.cancelAt) {
        assert.equal((await fetch(`http://127.0.0.1:${ports.api}/readyz`)).status, 200);
        if (scenario.web) assert.equal((await fetch(`http://localhost:${ports.web}/healthz`)).status, 200);
        // An actual database marker survives all subsequent restarts of this same owned cluster.
        const { PrismaClient } = await import("@prisma/client");
        const db = new PrismaClient({ datasourceUrl: `postgresql://filehub:filehub-local@127.0.0.1:${ports.pg}/filehub?schema=public` });
        try {
          if (index === 0) {
            await db.$executeRawUnsafe('CREATE TABLE "LifecycleMarker" (id integer PRIMARY KEY)');
            await db.$executeRawUnsafe('INSERT INTO "LifecycleMarker" VALUES (1)');
          }
          assert.deepEqual(await db.$queryRawUnsafe('SELECT id FROM "LifecycleMarker"'), [{ id: 1 }]);
        } finally { await db.$disconnect(); }
      }
      child.kill(scenario.signal);
      // Repeated signals must share shutdown, not race two PostgreSQL stop calls.
      child.kill(scenario.signal);
      const result = await Promise.race([exited, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error(`Shutdown timeout: ${state.output}`)), 35_000); timer.unref(); })]);
      assert.deepEqual(result, { code: 0, signal: null }, state.output);
      await eventually(async () => {
        if (Object.values(state.processes).some((pid) => pid && alive(pid))) return false;
        try { await assertPortsAvailable(checks); return true; } catch { return false; }
      });
      assert.match(state.output, /Yığın durduruldu/);
      state.cleaned = true;
    }
  } finally {
    for (const { child, processes, cleaned } of children) {
      if (cleaned) continue;
      if (child.exitCode === null && child.signalCode === null) await stopOwnedProcess(child, { group: true }).catch(() => undefined);
      // Only exact process groups reported by our live IPC child, never an unknown listener.
      for (const [name, pid] of Object.entries(processes)) {
        if (name === "postgres" || !pid || !alive(pid)) continue;
        try { process.kill(-pid, "SIGKILL"); } catch (error) { assert.equal(error.code, "ESRCH"); }
      }
    }
    // Do not remove an in-use cluster after a failed cleanup.
    await assertPortsAvailable(checks);
    await rm(directory, { recursive: true, force: true });
  }
});
