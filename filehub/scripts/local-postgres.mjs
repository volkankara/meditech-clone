import { fork, execFile } from "node:child_process";
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { stopOwnedProcess } from "./local-processes.mjs";

/** Start the owned cluster in a separate process so dependency exit hooks cannot stop the parent early. */
export async function startLocalPostgres(settings, { signal } = {}) {
  signal?.throwIfAborted();
  const child = fork(new URL("./local-postgres-child.mjs", import.meta.url), [], {
    detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  child.stdout.on("data", (chunk) => { if (settings.echo) process.stdout.write(chunk); });
  child.stderr.on("data", (chunk) => { if (settings.echo) process.stderr.write(chunk); });
  let stopping;
  let postgresPid;
  const stop = () => stopping ??= (async () => {
    // taskkill alone can leave the Windows cluster in crash recovery on restart.
    if (process.platform === "win32" && postgresPid) {
      const pid = await readFile(path.join(settings.databaseDir, "postmaster.pid"), "utf8").catch(() => "");
      if (Number(pid.split(/\r?\n/)[0]) === postgresPid) {
        const { pg_ctl } = await import("@embedded-postgres/windows-" + process.arch);
        await promisify(execFile)(pg_ctl, ["-D",settings.databaseDir,"-m","fast","-w","-t","30","stop"],{windowsHide:true});
      }
    }
    await stopOwnedProcess(child, { group:true });
  })();
  try {
    let clean = () => undefined;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Yerel PostgreSQL başlangıcı zaman aşımına uğradı.")), 60_000);
      const abort = () => reject(signal.reason);
      const failed = (error) => reject(error);
      const exited = (code, signalCode) => reject(new Error(`Yerel PostgreSQL hazır olmadan sonlandı (${code ?? signalCode}).`));
      const message = (value) => { if (value.ready) { postgresPid = value.postgresPid; resolve(); } else if (value.error) reject(new Error(value.error)); };
      child.once("error", failed);
      child.once("exit", exited);
      child.on("message", message);
      signal?.addEventListener("abort", abort, { once: true });
      clean = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        child.off("error", failed); child.off("exit", exited); child.off("message", message);
      };
      child.send(settings, (error) => { if (error) failed(error); });
      if (signal?.aborted) abort();
    }).finally(() => clean());
    return { stop, pid: child.pid, postgresPid };
  } catch (error) {
    await stop();
    throw error;
  }
}
