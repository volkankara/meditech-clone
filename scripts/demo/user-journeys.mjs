import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { demoHome, demoPorts } from './config.mjs';

const profile = process.env.MEDITECH_DEMO_PROFILE || '';
if (!/^ui-kabul(?:-[a-z0-9-]+)?$/.test(profile) || process.env.NODE_ENV === 'production') {
  throw new Error('Bu test örnek kayıt yazar. Ayrı bir ui-kabul profiliyle yerel demoyu başlatın.');
}
const require = createRequire(new URL('../../filehub/package.json', import.meta.url));
const { chromium, expect: playwrightExpect } = require('@playwright/test');
const expect = playwrightExpect.configure({ timeout: 9000 });
const { portal: port, web } = demoPorts();
const portal = 'http://127.0.0.1:' + port;
const fh = 'http://localhost:' + web;
const home = demoHome();
const tag = randomUUID().slice(0, 8);
const dir = resolve(home, 'kullanici-kabulu', tag);
await mkdir(dir, { recursive: true });
const password = (await readFile(resolve(home, 'demo-password.txt'), 'utf8')).trim();
const executablePath =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (!existsSync(chromium.executablePath()) &&
    process.platform === 'win32' &&
    [
      process.env.PROGRAMFILES + '/Google/Chrome/Application/chrome.exe',
      process.env['ProgramFiles(x86)'] + '/Microsoft/Edge/Application/msedge.exe',
    ].find(existsSync)) ||
  undefined;
const browser = await chromium.launch({ executablePath, headless: true });
const results = [],
  errors = [],
  pages = {};
const selected = (process.env.UI_GROUPS || 'session,hr,docs,mobile,filehub,workspace,management').split(',');
for (const key of selected)
  assert.ok(['session', 'hr', 'docs', 'mobile', 'filehub', 'workspace', 'management'].includes(key), key);
const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (scope, name) => scope.locator('[name="' + name + '"]');
const dialog = (page) => page.getByRole('dialog');
const main = (page) => page.locator('#main');
const row = (page, text) => page.getByRole('row').filter({ hasText: text });
const go = (page, path) => page.goto(portal + path);
const click = (page, name) => button(page, name).click();
const choose = async (select, text) => {
  const option = select.locator('option').filter({ hasText: text }).first();
  await option.waitFor({ state: 'attached' });
  await select.selectOption(await option.getAttribute('value'));
};
const employee = async (d, text) => {
  await d.getByPlaceholder('Ad veya sicil numarasıyla ara…').fill(text);
  await choose(d.getByLabel(/^Personel/), text);
};
const submit = async (p, name = 'Kaydet') => {
  await click(dialog(p), name);
  await expect(dialog(p)).toHaveCount(0);
};
async function pageFor(mobile = false) {
  const context = await browser.newContext({
    locale: 'tr-TR',
    timezoneId: 'Europe/Istanbul',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 960 },
    isMobile: mobile,
    hasTouch: mobile,
    acceptDownloads: true,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  page.on('pageerror', (e) => errors.push({ message: e.message, path: new URL(page.url()).pathname }));
  return page;
}
async function login(p, role) {
  await go(p, '/');
  await field(p, 'email').fill(role + '@ornek.invalid');
  await field(p, 'password').fill(password);
  await click(p, 'Oturum aç');
  await expect(main(p)).toContainText('Çalışan dağılımı', { timeout: 15000 });
}
async function run(id, kind, name, page, fn) {
  const started = Date.now();
  try {
    if (page) await page.bringToFront();
    await fn();
    results.push({ id, kind, name, ok: true, ms: Date.now() - started });
    console.log('PASS', id, name);
  } catch (e) {
    results.push({ id, kind, name, ok: false, ms: Date.now() - started });
    console.error('FAIL', id, name, '\n', String(e.message).replaceAll(password, '[gizli]').slice(0, 1600));
    // Parola veya sertifika parolası içerebilen formların hata görüntüsünü saklamayız.
    if (page && !(await page.locator('input[type=password]').count())) {
      await page.screenshot({ path: resolve(dir, id + '-hata.png') }).catch(() => {});
    }
    throw e;
  }
}
const ctx = {
  assert,
  expect,
  portal,
  fh,
  tag,
  dir,
  password,
  pages,
  pageFor,
  login,
  run,
  button,
  field,
  dialog,
  main,
  row,
  go,
  click,
  choose,
  employee,
  submit,
  capture: (p, id) => p.screenshot({ path: resolve(dir, id + '.png') }),
};
const startedAt = new Date().toISOString();
try {
  const roles = {
    session: ['member'],
    hr: ['hr', 'admin'],
    docs: ['editor', 'admin', 'member'],
    mobile: ['admin', 'member'],
    filehub: ['admin', 'member'],
    workspace: ['admin', 'member'],
    management: ['admin'],
  };
  for (const role of new Set(selected.flatMap((group) => roles[group]))) {
    const p = (pages[role] = await pageFor());
    await run('LOGIN-' + role, 'olumlu', role + ' hesabıyla parola kullanarak portalı açma', p, () =>
      login(p, role),
    );
  }
  for (const group of selected) {
    try {
      await (await import('./journeys/' + group + '.mjs')).default(ctx);
    } catch (e) {
      if (results.at(-1)?.ok !== false)
        results.push({ id: group + '-setup', ok: false, kind: 'kurulum', name: String(e.message) });
    }
  }
} catch {
  process.exitCode = 1;
} finally {
  const report = {
    startedAt,
    endedAt: new Date().toISOString(),
    tag,
    groups: selected,
    browser: browser.version(),
    results,
    errors,
  };
  await writeFile(resolve(dir, 'sonuclar.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
  console.log(
    'Rapor',
    dir,
    results.filter((r) => r.ok).length + '/' + results.length,
    'tarayıcı hatası',
    errors.length,
  );
  if (results.some((r) => !r.ok) || errors.length) process.exitCode = 1;
}
