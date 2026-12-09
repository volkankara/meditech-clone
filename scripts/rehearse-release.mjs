// Run against two local portal images on an isolated Compose project.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

const [blueImage, greenImage] = process.argv.slice(2);
if (!blueImage || !greenImage) throw new Error('İki yerel imaj etiketi verin: önceki-sürüm yeni-sürüm');
const exec = promisify(execFile);
const imageId = async (image) =>
  (await exec('docker', ['image', 'inspect', '--format', '{{.Id}}', image])).stdout.trim();
assert.notEqual(await imageId(blueImage), await imageId(greenImage), 'İki farklı imaj gerekir.');
const root = await mkdtemp(join(tmpdir(), 'buray-release-'));
const project = 'buray-rehearsal-' + randomBytes(6).toString('hex');
const file = join(root, 'compose.json');
const run = (...args) => exec('docker', ['compose', '-p', project, '-f', file, ...args]);
const ports = {};
let active = 'blue',
  failNextWrite = false;
const proxy = createServer((req, res) => {
  const target = active;
  const upstream = request(
    {
      hostname: '127.0.0.1',
      port: ports[target],
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (reply) => {
      if (
        failNextWrite &&
        req.method === 'POST' &&
        req.url.endsWith('/reports') &&
        reply.statusCode === 201
      ) {
        failNextWrite = false;
        reply.resume();
        reply.on('end', () => res.destroy());
        return;
      }
      res.writeHead(reply.statusCode, { ...reply.headers, 'x-rehearsal-slot': target });
      reply.pipe(res);
    },
  );
  upstream.on('error', () => {
    res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
});
proxy.listen(0, '127.0.0.1');
await once(proxy, 'listening');
const origin = 'http://127.0.0.1:' + proxy.address().port;
const secret = randomBytes(24).toString('hex');
const env = {
  DATABASE_URL: 'postgresql://portal:' + secret + '@db/portal',
  NODE_ENV: 'development',
  PUBLIC_ORIGIN: origin,
  HOST: '0.0.0.0',
};
const slot = (image) => ({
  image,
  environment: env,
  ports: ['127.0.0.1::4310'],
  healthcheck: {
    test: [
      'CMD',
      'node',
      '-e',
      "fetch('http://127.0.0.1:4310/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))",
    ],
    interval: '1s',
    timeout: '3s',
    retries: 30,
  },
});
const email = 'release@example.invalid',
  password = randomBytes(20).toString('hex');
let cookie = '',
  monitoring = false,
  monitor,
  checks = 0;
const problems = [];
const call = (route, body) =>
  fetch(origin + '/api' + route, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
const portOf = async (service) =>
  Number((await run('port', service, '4310')).stdout.trim().split(':').at(-1));
try {
  await writeFile(
    file,
    JSON.stringify({
      services: {
        db: {
          image: 'postgres:17-bookworm',
          environment: {
            POSTGRES_DB: 'portal',
            POSTGRES_USER: 'portal',
            POSTGRES_PASSWORD: secret,
          },
          healthcheck: { test: ['CMD', 'pg_isready', '-U', 'portal'], interval: '1s', retries: 30 },
        },
        blue: slot(blueImage),
        green: slot(greenImage),
      },
    }),
    { mode: 0o600 },
  );
  await run('up', '-d', '--wait', 'db');
  await run('run', '--rm', 'blue', 'node', 'dist/api/manage.js', 'migrate');
  await run(
    'run',
    '--rm',
    '-e',
    'PORTAL_EMAIL=' + email,
    '-e',
    'PORTAL_PASSWORD=' + password,
    '-e',
    'PORTAL_NAME=Prova',
    '-e',
    'PORTAL_ROLE=admin',
    'blue',
    'node',
    'dist/api/manage.js',
    'user',
  );
  await run('up', '-d', '--wait', 'blue');
  ports.blue = await portOf('blue');
  const login = await call('/auth/login', { email, password });
  assert.equal(login.status, 204);
  cookie = login.headers.get('set-cookie').split(';')[0];
  const context = await (await call('/organization/context')).json();
  const site = context.sites[0].id,
    path = '/safety/workplaces/' + site + '/reports';
  const payload = { operationId: randomUUID(), description: 'Sürüm geçişi prova bildirimi' };
  monitoring = true;
  monitor = (async () => {
    while (monitoring) {
      try {
        const r = await call('/auth/session');
        assert(r.ok && (await r.json()).user?.organizationId === context.organization.id);
        checks++;
      } catch (error) {
        problems.push(error.message);
      }
      await delay(40);
    }
  })();
  await run('run', '--rm', 'green', 'node', 'dist/api/manage.js', 'migrate');
  await run('up', '-d', '--wait', 'green');
  ports.green = await portOf('green');
  const ready = await fetch('http://127.0.0.1:' + ports.green + '/api' + path, {
    headers: { Cookie: cookie },
  });
  assert(ready.ok && Array.isArray(await ready.json()));
  failNextWrite = true;
  await assert.rejects(call(path, payload));
  assert.equal(failNextWrite, false, 'İlk sürüm kaydı işlemeli.');
  active = 'green';
  const retry = await call(path, payload);
  assert.equal(retry.status, 200);
  assert.equal(retry.headers.get('x-rehearsal-slot'), 'green');
  const { id } = await retry.json();
  for (const version of ['green', 'blue']) {
    active = version;
    const r = await call(path);
    assert.equal(r.headers.get('x-rehearsal-slot'), version);
    assert.deepEqual(
      (await r.json()).map((item) => [item.id, item.description]),
      [[id, payload.description]],
    );
  }
  monitoring = false;
  await monitor;
  assert(checks > 0);
  assert.deepEqual(problems, []);
  console.log(
    'Eski → yeni → eski: aynı oturum, tek bildirim, iki sürümden okuma başarılı. Oturum kontrolü:',
    checks,
  );
} finally {
  monitoring = false;
  await monitor;
  proxy.closeAllConnections();
  await new Promise((resolve) => proxy.close(resolve));
  try {
    await run('down', '--volumes', '--remove-orphans');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
