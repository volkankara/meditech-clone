import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import EmbeddedPostgres from 'embedded-postgres';
import { z } from 'zod';

function control(binary: string, args: string[], log: string) {
  return new Promise<void>((done, fail) => {
    const child = spawn(binary, args, { windowsHide: true, stdio: 'ignore' });
    child.once('error', fail);
    child.once('exit', (code) =>
      code === 0
        ? done()
        : fail(new Error('PostgreSQL denetim komutu başarısız (' + code + '). Günlük: ' + log)),
    );
  });
}
export async function startPostgres(dir: string, port: number) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const secretPath = join(dir, 'database.key');
  try {
    await writeFile(secretPath, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  const password = (await readFile(secretPath, 'utf8')).trim();
  const databaseDir = join(dir, 'postgres');
  const pg = new EmbeddedPostgres({
    databaseDir,
    port,
    password,
    user: 'portal_local',
    authMethod: 'scram-sha-256',
    persistent: true,
    autoRehydrateSymlinks: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => undefined,
  });
  if (!existsSync(join(databaseDir, 'PG_VERSION'))) await pg.initialise();
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const { pg_ctl: pgCtl } = z
    .object({ pg_ctl: z.string() })
    .parse(await import('@embedded-postgres/' + platform + '-' + process.arch));
  const log = join(dir, 'postgres.log');
  await control(
    pgCtl,
    ['-D', databaseDir, '-l', log, '-o', '-p ' + port + ' -h 127.0.0.1', '-w', '-t', '30', 'start'],
    log,
  );
  return {
    url: 'postgresql://portal_local:' + password + '@127.0.0.1:' + port + '/postgres',
    stop: () => control(pgCtl, ['-D', databaseDir, '-m', 'fast', '-w', '-t', '30', 'stop'], log),
  };
}
