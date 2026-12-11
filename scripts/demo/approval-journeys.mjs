import { resolve } from 'node:path';

export async function approvalJourneys({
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
}) {
  const title = 'Departman onayı ' + tag,
    docApi = (d) => '/api/filehub/dms/documents/' + d.id;
  let template, doc, run, v2, space;
  async function selectCard(key, mode) {
    await admin.locator('button[data-target="' + key + '"]').press('Enter');
    await admin.getByLabel('Seçili kartın işlemi', { exact: true }).selectOption(mode);
  }
  await check('İki departman için görüntüleme ve düzenleme onaylarını tasarımcıda yayımlama', async () => {
    await admin.goto(origin + base);
    const fixture = (await ok(admin, apiBase)).templates.find(
      (t) => t.name === 'Departmanlar arası belge onayı',
    );
    assert(fixture);
    assert.notEqual(fixture.graph.nodes[0].key, fixture.graph.nodes[1].key);
    await btn(admin, 'Yeni şablon').click();
    await admin.getByLabel('Şablon adı', { exact: true }).fill(title);
    await selectCard(fixture.graph.nodes[0].key, 'VIEW');
    await selectCard(fixture.graph.nodes[1].key, 'EDIT');
    const nodes = admin.locator('[data-node]');
    await nodes.nth(0).locator('[data-out]').press('Enter');
    await nodes.nth(1).locator('[data-in]').press('Enter');
    await expect(admin.getByText('Kartlar bağlandı.')).toBeVisible();
    await btn(admin, 'Yayımla').click();
    await expect(admin.getByText('Şablon yayımlandı. FileHub’da belgeye atanabilir.')).toBeVisible();
    template = (await ok(admin, apiBase)).templates.find((t) => t.name === title);
    assert.deepEqual(
      template.graph.nodes.map((n) => n.mode),
      ['VIEW', 'EDIT'],
    );
    await admin.screenshot({ path: resolve(folder, 'departman-onay-tasarimi.png') });
  });
  await check('Özel belgede yalnız A departmanına görüntüleme ve onay verilmesi', async () => {
    space = await ok(admin, '/api/filehub/spaces', {
      name: 'Kabul özel alan ' + tag,
      visibility: 'PRIVATE',
      quotaBytes: String(1024 ** 3),
    });
    doc = await makeDoc(admin, 'Departmanlar arası gizli belge ' + tag, space.id);
    for (const p of [hr, member]) assert.equal((await req(p, docApi(doc))).s, 404);
    const panel = await openDoc(admin, doc);
    await panel.getByLabel('Yayımlanmış akış şablonu').selectOption(String(template.id));
    await btn(panel, 'Akışı belgeye ata').click();
    await expect(panel.getByText(title + ' · Şablon v1')).toBeVisible();
    const details = await ok(hr, docApi(doc));
    assert.equal(details.access.flowPreview, true);
    assert(!details.access.actions.includes('edit'));
    assert(!details.access.actions.includes('download'));
    const mine = await ok(hr, '/api/filehub/dms/documents?queue=mine&q=' + encodeURIComponent(doc.name));
    assert(mine.documents.some((x) => x.id === doc.id && x.mine));
    assert.equal((await req(member, docApi(doc))).s, 404);
    assert.equal((await req(editor, docApi(doc))).s, 404);
    assert.equal((await req(hr, docApi(doc) + '/file?version=' + doc.versionId)).s, 403);
    const a = await openDoc(hr, doc);
    run = (await ok(hr, flowPath(doc) + '?versionId=' + doc.versionId)).run;
    const dialog = hr.getByRole('dialog');
    await dialog.getByRole('tab', { name: 'Önizleme', exact: true }).click();
    await expect(dialog.locator('.dms-pdf-canvas')).toBeVisible();
    await expect(dialog.getByText(/^Sayfa 1 \/ [1-9][0-9]*$/)).toBeVisible();
    assert.equal(
      (await req(hr, docApi(doc) + '/file?version=' + doc.versionId + '&disposition=inline')).s,
      200,
    );
    await dialog.getByRole('tab', { name: 'Belge iş akışı' }).click();
    assert.equal(
      (await req(hr, flowPath(doc) + '/ack', { versionId: doc.versionId, runId: run.id, position: 1 })).s,
      409,
    );
    assert.equal(
      (
        await req(hr, flowPath(doc) + '/assign', {
          versionId: doc.versionId,
          template: template.id,
          version: 1,
        })
      ).s,
      403,
    );
    await expect(btn(hr.getByRole('dialog'), 'Yeni sürüm')).toHaveCount(0);
    await btn(a, 'Adımı onayla').click();
    await expect(hr.getByRole('dialog')).toHaveCount(0);
    assert.equal((await req(hr, docApi(doc))).s, 404);
  });
  await check('B departmanı düzenler ve güncel sürümü onaylar, geçici erişimler kapanır', async () => {
    const b = await openDoc(member, doc),
      dialog = member.getByRole('dialog');
    const current = await ok(member, docApi(doc));
    assert(current.access.actions.includes('edit'));
    assert(!current.access.permissions.includes('document.manage_access'));
    await btn(dialog, 'Yeni sürüm').click();
    await dialog
      .locator('input[type=file]')
      .setInputFiles({
        name: 'degisiklik.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('B departmanı tarafından güncellenen örnek içerik.'),
      });
    await btn(dialog, 'Sürümü yükle ve işle').click();
    await expect(b.getByRole('heading', { name: 'Belge iş akışı · Sürüm 2' })).toBeVisible({
      timeout: 25000,
    });
    v2 = (await ok(member, docApi(doc))).document.currentVersionId;
    assert.notEqual(v2, doc.versionId);
    const state = await ok(member, flowPath(doc) + '?versionId=' + v2);
    assert.equal(state.run.id, run.id);
    assert.equal(state.run.position, 2);
    assert.equal(state.run.steps[0].decidedSequence, 1);
    assert.equal(state.run.steps[0].decision, 'APPROVED');
    const currentCard = b.locator('.dms-reading-steps li[data-current]');
    await expect(currentCard.locator('small')).toBeVisible();
    assert(await currentCard.evaluate((li) =>
      li.querySelector('small').getBoundingClientRect().top >= li.querySelector('b').getBoundingClientRect().bottom,
    ));
    await b.getByRole('button', { name: 'Adımı onayla' }).scrollIntoViewIfNeeded();
    await expect(member.locator('.toast')).toHaveCount(0, { timeout: 10000 });
    await member.screenshot({ path: resolve(folder, 'departman-sirasi.png') });
    await btn(b, 'Adımı onayla').click();
    await expect(dialog).toHaveCount(0);
    for (const p of [hr, member]) assert.equal((await req(p, docApi(doc))).s, 404);
    const finished = await ok(admin, flowPath(doc) + '?versionId=' + v2);
    assert.equal(finished.run.status, 'COMPLETED');
    assert.deepEqual(
      finished.run.steps.map((s) => s.decidedSequence),
      [1, 2],
    );
    assert.equal((await ok(admin, flowPath(doc) + '?versionId=' + doc.versionId)).current, false);
  });
  await check('Gerekçeli ret B’ye erişim açmaz ve iptal geçici erişimi geri alır', async () => {
    const d = await makeDoc(admin, 'Reddedilen gizli belge ' + tag, space.id);
    const input = { versionId: d.versionId, template: template.id, version: 1 };
    await ok(admin, flowPath(d) + '/assign', input);
    const a = await openDoc(hr, d);
    await btn(a, 'Adımı reddet').click();
    await expect(btn(a, 'Reddi kaydet')).toBeDisabled();
    await a.getByLabel('Ret gerekçesi').fill('İçerik güncellenmeli');
    await btn(a, 'Reddi kaydet').click();
    await expect(hr.getByRole('dialog')).toHaveCount(0);
    assert.equal((await req(member, docApi(d))).s, 404);
    assert.equal((await req(hr, docApi(d))).s, 404);
    const past = (await ok(admin, flowPath(d) + '?versionId=' + d.versionId)).past[0];
    assert.equal(past.status, 'REJECTED');
    assert.equal(past.reason, 'İçerik güncellenmeli');
    const assigned = await ok(admin, flowPath(d) + '/assign', input);
    await ok(admin, flowPath(d) + '/cancel', {
      versionId: d.versionId,
      position: 1,
      runId: assigned.id,
      reason: 'Atama geri alındı',
    });
    assert.equal((await req(hr, docApi(d))).s, 404);
  });
  await check(
    'Etkin kartta rol üyeliği değişince belge listesi ve içerik erişimi anında değişir',
    async () => {
      const settings = await ok(admin, apiBase),
        grp = settings.groups.find((g) => g.name === 'Proje heyeti ' + tag);
      const userId = (name) => settings.members.find((m) => m.name === name).id;
      const members = async (name) =>
        ok(admin, apiBase + '/groups', { id: grp.id, name: grp.name, userIds: [userId(name)] });
      await members('Ece Arslan');
      const t = await ok(admin, apiBase + '/templates', {
        name: 'Üyelik onayı ' + tag,
        revision: 0,
        publish: true,
        graph: { nodes: [{ ...template.graph.nodes[0], key: 'group:' + grp.id, mode: 'VIEW' }], edges: [] },
      });
      const d = await makeDoc(admin, 'Üye değişikliği ' + tag, space.id);
      const attached = await ok(admin, flowPath(d) + '/assign', {
        versionId: d.versionId,
        template: t.id,
        version: 1,
      });
      assert.equal((await req(hr, docApi(d))).s, 200);
      assert.equal((await req(editor, docApi(d))).s, 404);
      await members('Selin Aksoy');
      assert.equal((await req(hr, docApi(d))).s, 404);
      assert.equal((await ok(hr, '/api/filehub/dms/documents?q=' + encodeURIComponent(d.name))).total, 0);
      const replacement = await openDoc(editor, d);
      await expect(btn(replacement, 'Adımı onayla')).toBeVisible();
      await ok(admin, flowPath(d) + '/cancel', {
        versionId: d.versionId,
        runId: attached.id,
        position: 1,
        reason: 'Test tamamlandı',
      });
      assert.equal((await req(editor, docApi(d))).s, 404);
    },
  );
  await check('B için yalnız görüntüleme seçilirse düzenleme açılmaz ve ikinci departmanın reddi kaydedilir', async () => {
    await admin.goto(origin + base);
    await admin.getByRole('combobox', { name: 'Akış şablonu', exact: true }).selectOption(String(template.id));
    const card = admin.locator('[data-node]').nth(1);
    await card.getByRole('button', { name: /kartını seç$/ }).click();
    await admin.getByLabel('Seçili kartın işlemi', { exact: true }).selectOption('VIEW');
    await btn(admin, 'Yayımla').click();
    await expect(admin.getByText('Şablon yayımlandı. FileHub’da belgeye atanabilir.')).toBeVisible();
    const d = await makeDoc(admin, 'İki departman görüntüler ' + tag, space.id);
    const assigned = await ok(admin, flowPath(d) + '/assign', {
      versionId: d.versionId, template: template.id, version: 2,
    });
    const a = await openDoc(hr, d);
    await btn(a, 'Adımı onayla').click();
    await expect(hr.getByRole('dialog')).toHaveCount(0);
    const b = await openDoc(member, d);
    await expect(b.locator('li[data-current] small')).toHaveText('Görüntüleme ve onay');
    await expect(btn(member.getByRole('dialog'), 'Yeni sürüm')).toHaveCount(0);
    assert(!(await ok(member, docApi(d))).access.permissions.includes('document.edit'));
    const preview = await req(member, docApi(d) + '/file?version=' + d.versionId + '&disposition=inline');
    assert.equal(preview.s, 200);
    await btn(b, 'Adımı reddet').click();
    await b.getByLabel('Ret gerekçesi').fill('İkinci departman düzeltme istedi');
    await btn(b, 'Reddi kaydet').click();
    await expect(member.getByRole('dialog')).toHaveCount(0);
    for (const p of [hr, member]) assert.equal((await req(p, docApi(d))).s, 404);
    const history = await ok(admin, flowPath(d) + '?versionId=' + d.versionId);
    const result = history.past.find((r) => r.id === assigned.id);
    assert.equal(result.status, 'REJECTED');
    assert.equal(result.reason, 'İkinci departman düzeltme istedi');
    assert.deepEqual(result.steps.map((s) => [s.mode, s.decision, s.decidedSequence]), [
      ['VIEW', 'APPROVED', 1],
      ['VIEW', 'REJECTED', 1],
    ]);
  });
}
