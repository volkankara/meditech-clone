import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { stopOwnedProcess } from "../../scripts/local-processes.mjs";
import { once } from "node:events";

test("local launcher force-stops its own child if graceful shutdown stalls", async () => {
  const child = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"], { detached: process.platform !== "win32", stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((resolve) => child.stdout!.once("data", resolve));
  try {
    await stopOwnedProcess(child, { group: process.platform !== "win32", graceMs: 30 });
    assert.equal(child.signalCode, process.platform === "win32" ? "SIGTERM" : "SIGKILL");
    await stopOwnedProcess(child);
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); }
});
test("local launcher waits for a normal child's exit", async () => {
  const child = spawn(process.execPath, ["-e", "console.log('ready'); setInterval(() => {}, 1000)"], { stdio: ["ignore", "pipe", "ignore"] });
  await new Promise((resolve) => child.stdout!.once("data", resolve));
  await stopOwnedProcess(child, { graceMs: 1000 });
  assert.equal(child.signalCode, "SIGTERM");
});
test("local launcher escalates an owned grandchild even after its group leader exits", { skip: process.platform === "win32" }, async () => {
  const child = spawn(process.execPath, ["-e", `
    const { spawn } = require('node:child_process');
    const grandchild = spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"], { stdio: ['ignore', 'pipe', 'ignore'] });
    grandchild.stdout.once('data', () => console.log(grandchild.pid));
    setInterval(() => {}, 1000);
  `], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  const [bytes] = await once(child.stdout!, "data");
  const grandchildPid = Number(String(bytes).trim());
  try {
    await stopOwnedProcess(child, { group: true, graceMs: 100 });
    assert.equal(child.signalCode, "SIGTERM", "Leader exits gracefully before escalation");
    assert.throws(() => process.kill(grandchildPid, 0), { code: "ESRCH" }, "Grandchild must not survive the leader");
  } finally {
    try { process.kill(-child.pid!, "SIGKILL"); } catch { /* already stopped */ }
  }
});
