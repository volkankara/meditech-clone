import { existsSync } from 'node:fs';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

export const dataDir = resolve(
  process.env.PORTAL_DATA_DIR ??
    join(process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'BurayPortal', 'demo'),
);
const current = join(dataDir, 'portal-run.json');
const marker = z.object({
  runId: z.uuid(),
  pid: z.number().int().positive(),
  port: z.number().int().positive(),
});
async function readRun() {
  if (!existsSync(current)) return undefined;
  const run = marker.parse(JSON.parse(await readFile(current, 'utf8')) as unknown);
  try {
    process.kill(run.pid, 0);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return undefined;
    throw error;
  }
  return run;
}
export async function activePort() {
  return (await readRun())?.port;
}
const signalPath = (id: string) => join(dataDir, 'stop-' + id);
export async function registerRun(port: number, shutdown: () => Promise<void>) {
  await mkdir(dataDir, { recursive: true });
  const runId = randomUUID();
  await writeFile(current, JSON.stringify({ runId, pid: process.pid, port }), { mode: 0o600 });
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    try {
      await shutdown();
    } finally {
      if (existsSync(signalPath(runId))) await unlink(signalPath(runId));
      if (existsSync(current)) await unlink(current);
    }
  };
  const requestStop = () => {
    void stop().catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
  };
  const timer = setInterval(() => {
    if (existsSync(signalPath(runId))) requestStop();
  }, 400);
  timer.unref();
  process.once('SIGINT', requestStop);
  process.once('SIGTERM', requestStop);
}
export async function stopLocal() {
  const run = await readRun();
  if (!run) {
    console.log('Çalışan yerel portal bulunamadı.');
    return;
  }
  await writeFile(signalPath(run.runId), '', { mode: 0o600 });
  for (let attempt = 0; attempt < 240; attempt++) {
    if (!existsSync(current)) {
      console.log('Portal ve PostgreSQL kapatıldı.');
      return;
    }
    await delay(200);
  }
  throw new Error('Kapatma isteği gönderildi ancak henüz tamamlanmadı.');
}
