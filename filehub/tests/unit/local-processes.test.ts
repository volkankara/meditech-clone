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

test("group EPERM during post-exit teardown is rechecked, not accepted as successful shutdown", { skip: process.platform === "win32" }, async (t) => {
  const child = spawn(process.execPath, ["-e", "console.log('ready'); setInterval(() => {}, 1000)"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  await once(child.stdout!, "data");
  const kill = process.kill.bind(process);
  let checks = 0, forceAttempts = 0;
  const error = Object.assign(new Error("Synthetic post-exit group teardown"), { code: "EPERM" });
  const mock = t.mock.method(process, "kill", (pid: number, signal?: NodeJS.Signals | number) => {
    if (pid === -child.pid! && child.signalCode !== null) {
      if (signal === 0 && ++checks < 5) throw error;
      if (signal === "SIGKILL") { forceAttempts++; throw error; }
    }
    return kill(pid, signal);
  });
  // Keep escalation after the real exit event even when a shared host delays child startup/exit.
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  try {
    const exited = once(child, "exit");
    const stopped = stopOwnedProcess(child, { group: true, graceMs: 30 });
    await exited;
    t.mock.timers.tick(30);
    for (let attempt = 0; attempt < 5; attempt++) t.mock.timers.tick(25);
    await stopped;
    assert.ok(checks >= 5, "Only the later real ESRCH may resolve the shutdown");
    assert.equal(forceAttempts, 1, "Teardown EPERM on escalation also remains a pending observation");
    assert.equal(child.signalCode, "SIGTERM");
  } finally { t.mock.timers.reset(); mock.mock.restore(); if (child.signalCode === null) child.kill("SIGKILL"); }
});

test("persistent post-exit group permission failure rejects at the bounded deadline", { skip: process.platform === "win32" }, async (t) => {
  const child = spawn(process.execPath, ["-e", "console.log('ready'); setInterval(() => {}, 1000)"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  await once(child.stdout!, "data");
  const kill = process.kill.bind(process);
  const error = Object.assign(new Error("Synthetic live group permission failure"), { code: "EPERM" });
  const mock = t.mock.method(process, "kill", (pid: number, signal?: NodeJS.Signals | number) => {
    if (pid === -child.pid! && child.signalCode !== null) throw error;
    return kill(pid, signal);
  });
  const started = performance.now();
  try {
    await assert.rejects(stopOwnedProcess(child, { group: true, graceMs: 30 }), error);
    assert.ok(performance.now() - started >= 2000, "The observation window must not become an immediate false success");
    assert.ok(performance.now() - started < 3500, "A genuine permission problem must not wait forever");
  } finally { mock.mock.restore(); if (child.signalCode === null) child.kill("SIGKILL"); }
});

test("initial group signalling permission failure remains an immediate error", { skip: process.platform === "win32" }, async (t) => {
  const child = spawn(process.execPath, ["-e", "console.log('ready'); setInterval(() => {}, 1000)"], { detached: true, stdio: ["ignore", "pipe", "ignore"] });
  await once(child.stdout!, "data");
  const kill = process.kill.bind(process);
  const error = Object.assign(new Error("Synthetic initial signal permission failure"), { code: "EPERM" });
  const mock = t.mock.method(process, "kill", (pid: number, signal?: NodeJS.Signals | number) => {
    if (pid === -child.pid!) throw error;
    return kill(pid, signal);
  });
  try { await assert.rejects(stopOwnedProcess(child, { group: true, graceMs: 30 }), error); }
  finally { mock.mock.restore(); const exited = once(child, "exit"); child.kill("SIGKILL"); await exited; }
});
