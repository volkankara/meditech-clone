import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { stopOwnedProcess } from "../../scripts/local-processes.mjs";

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
