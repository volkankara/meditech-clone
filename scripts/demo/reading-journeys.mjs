import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { demoHome, demoPorts, requireAcceptanceProfile } from './config.mjs';
import { approvalJourneys } from './approval-journeys.mjs';
import { parallelJourneys } from './parallel-journeys.mjs';
await requireAcceptanceProfile();
const { chromium, expect } = createRequire(new URL('../../filehub/package.json', import.meta.url))(
  '@playwright/test',
);
const home = demoHome(),
  origin = 'http://127.0.0.1:' + demoPorts().portal,
  password = (await readFile(resolve(home, 'demo-password.txt'), 'utf8')).trim();
const tag = randomUUID().slice(0, 8),
  folder = resolve(home, 'akis-kabulu', tag),
  passed = [],
  errors = [];
await mkdir(folder, { recursive: true });
const binary =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  [
    chromium.executablePath(),
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find(existsSync);
const browser = await chromium.launch({ executablePath: binary, headless: true });
const btn = (p, name) => p.getByRole('button', { name, exact: true }),
  title = 'Okuma kabulü ' + tag,
  roleName = 'Proje heyeti ' + tag;
const base = '/sistem-tanimlari/is-akislari',
  apiBase = '/api/system/flows';
let fake,
  erpDown = false,
  doc,
  doc2,
  template,
  run,
  hrKey,
  gmKey,
  admin,
  hr,
  member,
  editor;
async function check(label, fn) {
  await fn();
  passed.push(label);
  console.log('PASS', label);
}
async function login(role, mobile = false) {
  const context = await browser.newContext({
    locale: 'tr-TR',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
    hasTouch: mobile,
    isMobile: mobile,
  });
  const p = await context.newPage();
  p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(origin);
  await p.locator('[name=email]').fill(role + '@ornek.invalid');
  await p.locator('[name=password]').fill(password);
  await btn(p, 'Oturum aç').click();
  await expect(p.locator('#main')).toBeVisible({ timeout: 20000 });
  return p;
}
async function req(p, path, body, method) {
  return p.evaluate(
    async ({ path, body, method }) => {
      let headers = { 'content-type': 'application/json', 'x-organization': '1' };
      if (path.startsWith('/api/filehub/')) {
        const c = await fetch('/api/filehub/connect', { method: 'POST', headers, body: '{}' });
        if (!c.ok) throw Error('connect ' + c.status);
        headers['x-csrf-token'] = (await c.json()).csrfToken;
      }
      const r = await fetch(path, {
        method: method ?? (body === undefined ? 'GET' : 'POST'),
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { s: r.status, d: await r.json().catch(() => null) };
    },
    { path, body, method },
  );
}
async function ok(p, path, body, method) {
  const r = await req(p, path, body, method);
  assert(r.s < 300, path + ' ' + JSON.stringify(r));
  return r.d;
}
async function makeDoc(p, name, targetSpace) {
  const state = await ok(
    p,
    '/api/filehub/dms/documents?q=' + encodeURIComponent('Hat ölçüm ve kalibrasyon kaydı'),
  );
  const sample = state.documents.find((d) => d.title === 'Hat ölçüm ve kalibrasyon kaydı');
  assert(sample, 'Yerel Kalite belgesi gerekli');
  const detail = await ok(p, '/api/filehub/dms/documents/' + sample.id);
  return p.evaluate(
    async ({ spaceId, name, restricted, pdf }) => {
      const h = { 'content-type': 'application/json' },
        conn = await fetch('/api/filehub/connect', { method: 'POST', headers: h, body: '{}' }),
        { csrfToken } = await conn.json(),
        form = new FormData();
      form.set('spaceId', spaceId);
      form.set('uploadId', crypto.randomUUID());
      form.set(
        'metadata',
        JSON.stringify({
          title: name,
          type: 'Diğer',
          project: 'Akış testi',
          ...(restricted ? { confidentiality: 'TOP_SECRET' } : {}),
        }),
      );
      form.set(
        'file',
        pdf
          ? new File([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], name + '.pdf', {
              type: 'application/pdf',
            })
          : new File(['Örnek belge içeriği.'], name + '.txt', { type: 'text/plain' }),
      );
      const r = await fetch('/api/filehub/dms/documents', {
        method: 'POST',
        headers: { 'x-csrf-token': csrfToken },
        body: form,
      });
      const d = await r.json();
      if (!r.ok) throw Error('Belge örneği ' + r.status + ' ' + JSON.stringify(d));
      return { ...d, name };
    },
    {
      spaceId: targetSpace ?? detail.space.id,
      name,
      restricted: !!targetSpace,
      pdf: targetSpace
        ? (
            await readFile(new URL('../../filehub/tests/fixtures/pilot-digital.pdf', import.meta.url))
          ).toString('base64')
        : null,
    },
  );
}
async function openDoc(p, d) {
  await p.goto(origin + '/filehub/belgeler');
  await p.locator('.dms-doc-link').filter({ hasText: d.name }).first().click();
  const dialog = p.getByRole('dialog');
  await dialog.getByRole('tab', { name: 'Belge iş akışı' }).click();
  const panel = dialog.getByRole('region', { name: 'Belgenin iş akışı' });
  await expect(panel).toBeVisible();
  return panel;
}
const flowPath = (d) => '/api/filehub/dms/documents/' + d.id + '/reading-flow';
async function drag(p, from, to) {
  await from.scrollIntoViewIfNeeded();
  const a = await from.boundingBox();
  assert(a);
  const b = to.boundingBox ? await to.boundingBox() : to;
  assert(b);
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(b.x + (b.width ?? 0) / 2, b.y + (b.height ?? 0) / 2, { steps: 14 });
  await p.mouse.up();
}
async function chooseTarget(p, key) {
  const tile = p.locator('button[data-target]').filter({ visible: true });
  const target = tile.and(p.locator('[data-target="' + key + '"]'));
  await target.scrollIntoViewIfNeeded();
  return target;
}
try {
  if (process.env.FLOW_TEST_ERP_PORT) {
    const tenant = 'b67d4af7-71e1-4872-88f5-a85e47b40bd2',
      unit = '879a4622-7903-498d-8ab3-aadc744a64ff';
    fake = createServer((q, s) => {
      s.setHeader('content-type', 'application/json');
      if (q.headers.authorization !== 'Bearer local-acceptance-only' || erpDown) {
        s.statusCode = 503;
        s.end('{}');
        return;
      }
      const data =
        q.url === '/api/iam/me'
          ? { tenantId: tenant, isActive: true }
          : q.url === '/api/organizations?type=department&isActive=true'
            ? [
                {
                  id: unit,
                  tenantId: tenant,
                  type: 'department',
                  name: 'ERP İnsan Kaynakları',
                  isActive: true,
                },
              ]
            : null;
      s.end(JSON.stringify({ success: !!data, data }));
    });
    fake.listen(Number(process.env.FLOW_TEST_ERP_PORT), '127.0.0.1');
    await once(fake, 'listening');
  }
  [admin, hr, member, editor] = await Promise.all([
    login('admin'),
    login('hr'),
    login('member', true),
    login('editor'),
  ]);
  const hrAccount = (await ok(admin, apiBase)).members.find((m) => m.name === 'Ece Arslan');
  assert(hrAccount, 'Örnek İK hesabı bulunamadı');
  if (hrAccount.designer) {
    await ok(admin, apiBase + '/designers/' + hrAccount.id, { enabled: false }, 'PUT');
    await hr.reload();
  }
  await check('Ayrı ana menü ve yetkisiz tasarım erişiminin reddi', async () => {
    await admin.goto(origin + base);
    await expect(admin.getByRole('heading', { name: 'İş Akışları', exact: true })).toBeVisible();
    await expect(hr.getByRole('button', { name: 'Sistem Tanımları' })).toHaveCount(0);
    assert.equal((await req(editor, apiBase)).s, 403);
    await member.goto(origin + base);
    await expect(member.getByText('İş akışı tasarlama yetkiniz yok.', { exact: true })).toBeVisible();
  });
  await check('Yönetici üyeye tasarım yetkisi verir ve özel rol tanımlar', async () => {
    await admin.getByText('Tasarım yetkileri', { exact: true }).click();
    await admin.getByLabel('Kurum üyesi').selectOption({ label: 'Ece Arslan' });
    await btn(admin, 'Yetki ver').click();
    await expect(btn(admin, 'Yetkiyi kaldır')).toBeVisible();
    await admin.getByText('Özel roller', { exact: true }).click();
    await admin.getByLabel('Rol adı', { exact: true }).fill(roleName);
    await admin.getByRole('checkbox', { name: 'Emre Yılmaz' }).check();
    await btn(admin, 'Rolü kaydet').click();
    await expect(admin.getByText('Rol ve üyeleri kaydedildi.')).toBeVisible();
    await hr.goto(origin + base);
    await expect(hr.getByRole('heading', { name: 'İş Akışları', exact: true })).toBeVisible();
    await expect(hr.getByText('Tasarım yetkileri', { exact: true })).toHaveCount(0);
  });
  if (fake)
    await check('ERP okuma, açık departman eşlemesi ve kesintide koruma', async () => {
      await admin.getByText('ERP departmanları', { exact: true }).click();
      await btn(admin, 'ERP’den güncelle').click();
      const mapping = admin.getByLabel('ERP İnsan Kaynakları için portal departmanı', { exact: true });
      await expect(admin.getByText('ERP departmanları güncellendi.')).toBeVisible();
      await mapping.selectOption({ label: 'İnsan Kaynakları' });
      await expect(admin.getByText('Departman eşlemesi kaydedildi.')).toBeVisible();
      erpDown = true;
      await btn(admin, 'ERP’den güncelle').click();
      await expect(admin.getByRole('alert')).toContainText('Son başarılı eşleme');
      erpDown = false;
      assert((await ok(admin, apiBase)).targets.some((t) => t.kind === 'erp' && t.members > 0));
    });
  await check('Sürükle bırak ile farklı kaynaklardan kart ekleme ve bağlama', async () => {
    await hr.reload();
    const data = await ok(hr, apiBase);
    hrKey = data.targets.find(
      (t) =>
        t.kind === (fake ? 'erp' : 'department') &&
        t.label === (fake ? 'ERP İnsan Kaynakları' : 'İnsan Kaynakları'),
    ).key;
    gmKey = data.targets.find((t) => t.kind === 'group' && t.label === 'Genel Müdür').key;
    await btn(hr, 'Yeni şablon').click();
    await hr.getByLabel('Şablon adı', { exact: true }).fill(title);
    await btn(hr, 'Yayımla').click();
    await expect(hr.getByRole('alert')).toContainText('en az bir kart');
    const board = hr.getByRole('group', { name: 'Akış şeması' });
    await board.scrollIntoViewIfNeeded();
    for (const [key, y] of [
      [hrKey, 0.26],
      [gmKey, 0.72],
    ]) {
      const tile = await chooseTarget(hr, key),
        b = await board.boundingBox();
      await drag(hr, tile, { x: b.x + b.width * y, y: b.y + b.height * y });
    }
    await expect(hr.locator('[data-node]')).toHaveCount(2);
    await btn(hr, 'Yayımla').click();
    await expect(hr.getByRole('alert')).toContainText('Başlangıç kartlarını bağlayın');
    const nodes = hr.locator('[data-node]');
    await drag(hr, nodes.nth(0).locator('[data-out]'), nodes.nth(1).locator('[data-in]'));
    await expect(hr.getByText('Kartlar bağlandı.')).toBeVisible();
    await nodes.nth(1).locator('[data-out]').click();
    await nodes.nth(0).locator('[data-in]').click();
    await expect(hr.getByText('Akışta döngü olamaz.')).toBeVisible();
    await btn(hr, 'Taslağı kaydet').click();
    await expect(hr.getByText('Taslak kaydedildi.')).toBeVisible();
    template = (await ok(hr, apiBase)).templates.find((t) => t.name === title);
    assert.equal(template.version, 0);
    await btn(hr, 'Sırayı dene').click();
    await expect(hr.getByText('Prova · Sıradaki adım 1 / 2')).toBeVisible();
    await hr.screenshot({ path: resolve(folder, 'tasarim.png') });
    await btn(hr, 'Yayımla').click();
    await expect(hr.getByText('Şablon yayımlandı. FileHub’da belgeye atanabilir.')).toBeVisible();
    template = (await ok(hr, apiBase)).templates.find((t) => t.name === title);
    assert.equal(template.version, 1);
  });
  await check('Dar ekranda klavyeyle kart ekleme, bağlama ve konumları koruma', async () => {
    await hr.setViewportSize({ width: 390, height: 844 });
    await btn(hr, 'Yeni şablon').click();
    const name = 'Klavye kabulü ' + tag;
    await hr.getByLabel('Şablon adı', { exact: true }).fill(name);
    await (await chooseTarget(hr, gmKey)).press('Enter');
    await expect(hr.locator('[data-node]')).toHaveCount(1);
    await btn(hr, 'Taslağı kaydet').click();
    await expect(hr.getByText('Taslak kaydedildi.')).toBeVisible();
    const original = (await ok(hr, apiBase)).templates.find((t) => t.name === name);
    await (await chooseTarget(hr, hrKey)).press('Enter');
    const nodes = hr.locator('[data-node]');
    await expect(nodes).toHaveCount(2);
    await nodes.nth(1).locator('[data-out]').press('Enter');
    await nodes.nth(0).locator('[data-in]').press('Enter');
    await expect(hr.getByText('Kartlar bağlandı.')).toBeVisible();
    await btn(hr, 'Yayımla').click();
    await expect(hr.getByText('Şablon yayımlandı. FileHub’da belgeye atanabilir.')).toBeVisible();
    const latest = (await ok(hr, apiBase)).templates.find((t) => t.id === original.id);
    assert.deepEqual(latest.graph.nodes[0], original.graph.nodes[0]);
    assert.equal(latest.graph.edges[0].from, latest.graph.nodes[1].id);
    await ok(hr, apiBase + '/templates/' + latest.id + '/archive', { revision: latest.revision });
    await hr.setViewportSize({ width: 1440, height: 1000 });
  });
  doc = await makeDoc(admin, 'Kabul okuma ' + tag);
  doc2 = await makeDoc(admin, 'Kabul iptal ' + tag);
  await check('Belgeye yayımlanan sürümü atama ve mükerrer atamayı durdurma', async () => {
    const panel = await openDoc(admin, doc);
    await panel.getByLabel('Yayımlanmış akış şablonu').selectOption(String(template.id));
    await btn(panel, 'Akışı belgeye ata').click();
    await expect(panel.getByText(title + ' · Şablon v1')).toBeVisible();
    run = (await ok(admin, flowPath(doc) + '?versionId=' + doc.versionId)).run;
    assert.equal(
      (
        await req(admin, flowPath(doc) + '/assign', {
          versionId: doc.versionId,
          template: template.id,
          version: 1,
        })
      ).s,
      409,
    );
    await expect(btn(panel, 'Okudum')).toHaveCount(0);
    assert.equal(
      (await req(admin, flowPath(doc) + '/ack', { versionId: doc.versionId, runId: run.id, position: 1 })).s,
      403,
    );
    await admin.screenshot({ path: resolve(folder, 'belge-atamasi.png') });
  });
  await check('Yeni şablon sürümü eski atamayı değiştirmez, tasarım yetkisi geri alınabilir', async () => {
    await admin.goto(origin + base);
    const d = await ok(admin, apiBase);
    const latest = d.templates.find((t) => t.id === template.id);
    await ok(
      admin,
      apiBase + '/templates/' + template.id,
      {
        name: title,
        graph: { nodes: [latest.graph.nodes[1]], edges: [] },
        revision: latest.revision,
        publish: true,
      },
      'PUT',
    );
    const assignment = (await ok(admin, flowPath(doc) + '?versionId=' + doc.versionId)).run;
    assert.equal(assignment.templateVersion, 1);
    assert.equal(assignment.steps.length, 2);
    await admin.getByText('Tasarım yetkileri', { exact: true }).click();
    await admin.getByLabel('Kurum üyesi').selectOption({ label: 'Ece Arslan · Yetkili' });
    await btn(admin, 'Yetkiyi kaldır').click();
    await expect(btn(admin, 'Yetki ver')).toBeVisible();
    assert.equal((await req(hr, apiBase)).s, 403);
  });
  await check('İK ve Genel Müdür sıralı teyitleri, tekrar tıklama ve mobil görünüm', async () => {
    const denied = await openDoc(member, doc);
    await expect(denied.getByText(title + ' · Şablon v1')).toBeVisible();
    await expect(btn(denied, 'Okudum')).toHaveCount(0);
    await denied.locator('.dms-reading-steps').scrollIntoViewIfNeeded();
    await member.screenshot({ path: resolve(folder, 'mobil.png') });
    assert.equal(
      (await req(member, flowPath(doc) + '/ack', { versionId: doc.versionId, runId: run.id, position: 1 })).s,
      403,
    );
    const first = await openDoc(hr, doc);
    await btn(first, 'Okudum').click();
    await expect(first.getByText('Okuma teyidiniz kaydedildi.')).toBeVisible();
    const replay = await Promise.all(
      [1, 2].map(() =>
        req(hr, flowPath(doc) + '/ack', { versionId: doc.versionId, runId: run.id, position: 1 }),
      ),
    );
    assert(replay.every((r) => r.s === 200));
    assert.equal((await ok(hr, flowPath(doc) + '?versionId=' + doc.versionId)).run.position, 2);
    const last = await openDoc(admin, doc);
    await btn(last, 'Okudum').click();
    await expect(last.getByText('Tüm adımlar tamamlandı.')).toBeVisible();
    const audit = (await ok(admin, flowPath(doc) + '?versionId=' + doc.versionId)).run;
    assert.deepEqual(
      audit.steps.map((s) => s.reader.displayName),
      ['Ece Arslan', 'Deniz Aydın'],
    );
  });
  await check('Atamayı gerekçeyle iptal etme ve eski sürümü yeniden atayamama', async () => {
    const panel = await openDoc(admin, doc2);
    await panel.getByLabel('Yayımlanmış akış şablonu').selectOption(String(template.id));
    await btn(panel, 'Akışı belgeye ata').click();
    await expect(panel.getByText(title + ' · Şablon v2')).toBeVisible();
    await btn(panel, 'Akışı iptal et').click();
    await expect(btn(panel, 'İptali onayla')).toBeDisabled();
    await panel.getByLabel('İptal gerekçesi').fill('Kabul testi tamamlandı');
    await btn(panel, 'İptali onayla').click();
    await expect(panel.getByText('Durdurulan atamalar (1)')).toBeVisible();
    assert.equal(
      (
        await req(admin, flowPath(doc2) + '/assign', {
          versionId: doc2.versionId,
          template: template.id,
          version: 1,
        })
      ).s,
      409,
    );
    const latest = (await ok(admin, apiBase)).templates.find((t) => t.id === template.id);
    await ok(admin, apiBase + '/templates/' + template.id + '/archive', { revision: latest.revision });
    assert.equal(
      (
        await req(admin, flowPath(doc2) + '/assign', {
          versionId: doc2.versionId,
          template: template.id,
          version: 2,
        })
      ).s,
      409,
    );
    assert.equal((await ok(admin, flowPath(doc) + '?versionId=' + doc.versionId)).run.status, 'COMPLETED');
  });
  await check('Üyesiz rol, eşzamanlı atama ve üyeliği kaldırılan okuyucu', async () => {
    const group = (await ok(admin, apiBase)).groups.find((g) => g.name === roleName);
    const setMembers = (userIds) => ok(admin, apiBase + '/groups', { id: group.id, name: roleName, userIds });
    await setMembers([]);
    const one = { id: randomUUID(), key: 'group:' + group.id, x: 0.5, y: 0.5 };
    const saved = await ok(admin, apiBase + '/templates', {
      name: 'Kabul sürüm kontrolü ' + tag,
      graph: { nodes: [one], edges: [] },
      revision: 0,
      publish: true,
    });
    const input = { versionId: doc2.versionId, template: saved.id, version: 1 };
    const panel = await openDoc(admin, doc2);
    await panel.getByLabel('Yayımlanmış akış şablonu').selectOption(String(saved.id));
    await btn(panel, 'Akışı belgeye ata').click();
    await expect(panel.getByRole('alert')).toContainText(
      'bu belgeyi görebilen etkin bir kullanıcı bulunamadı',
    );
    assert.equal((await ok(admin, flowPath(doc2) + '?versionId=' + doc2.versionId)).run, null);
    const adminId = (await ok(admin, apiBase)).members.find((m) => m.name === 'Deniz Aydın').id;
    await setMembers([adminId, hrAccount.id]);
    const parallel = await Promise.all([1, 2].map(() => req(admin, flowPath(doc2) + '/assign', input)));
    assert.deepEqual(parallel.map((r) => r.s).sort(), [201, 409]);
    const first = await openDoc(hr, doc2);
    await expect(btn(first, 'Okudum')).toBeVisible();
    const active = (await ok(admin, flowPath(doc2) + '?versionId=' + doc2.versionId)).run;
    await setMembers([adminId]);
    await btn(first, 'Okudum').click();
    await expect(first.getByRole('alert')).toContainText('yetkili değilsiniz');
    assert.equal((await ok(hr, flowPath(doc2) + '?versionId=' + doc2.versionId)).run.steps[0].reader, null);
    assert.equal(
      (await req(admin, flowPath(doc) + '/ack', { versionId: doc.versionId, runId: active.id, position: 1 }))
        .s,
      404,
    );
  });
  await check('Yeni belge sürümü boş başlar, önceki sürümün okuma kaydı korunur', async () => {
    const path = '/api/filehub/dms/documents/' + doc2.id,
      detail = await ok(admin, path);
    const active = (await ok(admin, flowPath(doc2) + '?versionId=' + doc2.versionId)).run;
    const next = await admin.evaluate(
      async ({ path, revision }) => {
        const c = await fetch('/api/filehub/connect', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          }),
          { csrfToken } = await c.json();
        const form = new FormData();
        form.set('revision', String(revision));
        form.set('file', new File(['Güncel örnek içerik.'], 'guncel.txt', { type: 'text/plain' }));
        const res = await fetch(path + '/versions', {
          method: 'POST',
          headers: { 'x-csrf-token': csrfToken },
          body: form,
        });
        if (res.status !== 201) throw Error('Yeni sürüm ' + res.status + ' ' + (await res.text()));
        return res.json();
      },
      { path, revision: detail.document.revision },
    );
    assert.notEqual(next.versionId, doc2.versionId);
    const past = await ok(admin, flowPath(doc2) + '?versionId=' + doc2.versionId);
    assert.equal(past.current, false);
    assert.equal(past.canAck, false);
    assert.equal(past.run.id, active.id);
    assert.equal(
      (
        await req(admin, flowPath(doc2) + '/ack', {
          versionId: doc2.versionId,
          runId: active.id,
          position: 1,
        })
      ).s,
      409,
    );
    const current = await ok(admin, flowPath(doc2) + '?versionId=' + next.versionId);
    assert.equal(current.run, null);
    assert.equal(current.current, true);
    const panel = await openDoc(admin, doc2);
    await expect(panel.getByRole('heading', { name: 'Belge iş akışı · Sürüm 2' })).toBeVisible();
    await expect(panel.getByText('Bu belge sürümüne iş akışı atanmamış.')).toBeVisible();
  });
  await check('Yayımlanmış belgeye atama onay durumunu ve dağıtılan sürümü korur', async () => {
    const name = 'Hat ölçüm ve kalibrasyon kaydı';
    const list = await ok(admin, '/api/filehub/dms/documents?q=' + encodeURIComponent(name));
    const id = list.documents.find((d) => d.title === name).id,
      path = '/api/filehub/dms/documents/' + id;
    const info = (await ok(admin, path)).document;
    assert.equal(info.currentVersionId, info.releasedVersionId);
    assert(info.releasedVersionId);
    const sample = { id, name, versionId: info.currentVersionId };
    const builtin = (await ok(admin, apiBase)).templates.find(
      (t) => t.name === 'Sıralı okuma teyidi' && !t.archived,
    );
    await openDoc(admin, sample);
    const added = await ok(admin, flowPath(sample) + '/assign', {
      versionId: sample.versionId,
      template: builtin.id,
      version: builtin.version,
    });
    try {
      const current = (await ok(admin, path)).document;
      assert.equal(current.status, info.status);
      assert.equal(current.releasedVersionId, info.releasedVersionId);
      assert.equal((await ok(hr, flowPath(sample) + '?versionId=' + sample.versionId)).canAck, true);
    } finally {
      await ok(admin, flowPath(sample) + '/cancel', {
        versionId: sample.versionId,
        runId: added.id,
        position: 1,
        reason: 'Yerel kabul testi sona erdi.',
      });
    }
  });
  const journeyContext = {
    admin,
    hr,
    member,
    editor,
    base,
    apiBase,
    btn,
    check,
    ok,
    req,
    makeDoc,
    openDoc,
    flowPath,
    tag,
    origin,
    folder,
    expect,
    assert,
  };
  await approvalJourneys(journeyContext);
  await parallelJourneys(journeyContext);
  assert.deepEqual(errors, []);
  console.log('Tüm akış senaryoları geçti:', passed.length);
} catch (e) {
  errors.push(e.message);
  if (hr) await hr.screenshot({ path: resolve(folder, 'hata-ik.png') }).catch(() => {});
  if (admin) await admin.screenshot({ path: resolve(folder, 'hata-admin.png') }).catch(() => {});
  throw e;
} finally {
  await writeFile(resolve(folder, 'sonuc.json'), JSON.stringify({ passed, errors }, null, 2));
  await browser.close();
  if (fake) await new Promise((done) => fake.close(done));
}
