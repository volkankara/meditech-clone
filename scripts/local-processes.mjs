/**
 * Stop only a child owned by this launcher. POSIX children start in their own process group.
 * @param {import('node:child_process').ChildProcess} child
 * @param {{ graceMs?: number; group?: boolean }} options
 */
export function stopOwnedProcess(child, { graceMs = 8000, group = false } = {}) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const send = (signal) => {
      try { if (group && process.platform !== "win32") process.kill(-child.pid, signal); else child.kill(signal); }
      catch (error) { if (error.code !== "ESRCH") reject(error); }
    };
    const timer = setTimeout(() => send("SIGKILL"), graceMs);
    child.once("exit", () => { clearTimeout(timer); resolve(undefined); });
    send("SIGTERM");
  });
}
