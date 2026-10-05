import { spawn } from "node:child_process";

/**
 * Stop only a child owned by this launcher. POSIX children start in their own process group.
 * @param {import('node:child_process').ChildProcess} child
 * @param {{ graceMs?: number; group?: boolean }} options
 */
export function stopOwnedProcess(child, { graceMs = 8000, group = false } = {}) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  if (group && process.platform === "win32") {
    return new Promise((resolve, reject) => {
      const task = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
      const timer = setTimeout(() => { task.kill(); reject(new Error(`Owned process tree ${child.pid} did not stop`)); }, graceMs + 2000);
      child.once("exit", () => { clearTimeout(timer); resolve(undefined); });
      task.once("error", (error) => { clearTimeout(timer); reject(error); });
    });
  }
  return new Promise((resolve, reject) => {
    const wholeGroup = group && process.platform !== "win32";
    let exited = false;
    let forced = false;
    let poll;
    const finish = (error) => {
      clearTimeout(timer);
      clearInterval(poll);
      child.off("exit", onExit);
      if (error) reject(error); else resolve(undefined);
    };
    const send = (signal) => {
      try { if (wholeGroup) process.kill(-child.pid, signal); else child.kill(signal); }
      catch (error) { if (error.code !== "ESRCH") finish(error); }
    };
    const check = () => {
      if (!exited) return;
      if (!wholeGroup) return finish();
      // A group leader can exit while an owned grandchild still ignores SIGTERM.
      // Do not cancel escalation merely because the direct child has exited.
      try { process.kill(-child.pid, 0); }
      catch (error) { if (error.code === "ESRCH") finish(); else finish(error); }
    };
    const onExit = () => { exited = true; check(); };
    const timer = setTimeout(() => { forced = true; send("SIGKILL"); }, graceMs);
    child.once("exit", onExit);
    const deadline = Date.now() + graceMs + 2000;
    poll = setInterval(() => {
      check();
      if (forced && Date.now() > deadline) finish(new Error(`Owned process group ${child.pid} did not stop after SIGKILL`));
    }, 25);
    send("SIGTERM");
  });
}
