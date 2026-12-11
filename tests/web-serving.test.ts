import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import express from 'express';
import { serveWeb } from '../apps/api/src/app';

test('Noktayla başlayan üst klasörde hem ana sayfa hem doğrudan ekran adresi açılır', async () => {
  const home = await mkdtemp(join(tmpdir(), 'portal-web-'));
  const dir = join(home, '.yerel', 'dist', 'web');
  const html = '<!doctype html><title>Örnek portal</title>';
  try {
    await mkdir(join(dir, 'assets'), { recursive: true });
    await Promise.all([
      writeFile(join(dir, 'index.html'), html),
      writeFile(join(dir, 'assets', 'uygulama.js'), 'void 0;'),
      writeFile(join(dir, 'assets', '.ornek'), 'sunulmayan örnek'),
    ]);
    const app = express();
    serveWeb(app, dir);
    const server = app.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
      for (const route of ['/', '/personel/12', '/dokumanlar/dijital-arsiv']) {
        const res = await fetch(origin + route, { headers: { accept: 'text/html' } });
        assert.equal(res.status, 200);
        assert.equal(await res.text(), html);
        assert.equal(res.headers.get('cache-control'), 'no-cache');
      }
      const asset = await fetch(origin + '/assets/uygulama.js');
      assert.equal(await asset.text(), 'void 0;');
      assert.match(asset.headers.get('cache-control') ?? '', /immutable/);
      for (const route of ['/assets/yok.js', '/assets/.ornek']) {
        assert.equal((await fetch(origin + route)).status, 404);
      }
    } finally {
      await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
