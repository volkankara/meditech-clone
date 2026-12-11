export default async function filehub({
  assert,
  expect,
  run,
  pages,
  portal,
  fh,
  go,
  main,
  click,
  button,
  field,
  choose,
  tag,
  capture,
}) {
  const p = pages.admin,
    member = pages.member,
    title = 'Kabul saha talimatı ' + tag,
    token = 'sahatalimat' + tag;
  const d = p.getByRole('dialog'),
    check = (id, kind, name, page, fn) => run('FH-' + id, kind, name, page, fn);
  const land = async (page, section) => {
    await go(page, '/filehub');
    await click(main(page), section + ' ekranını aç');
    await page.waitForURL((url) => url.origin === fh);
    await expect(page.getByRole('link', { name: /Meditech çalışma alanı/ })).toBeVisible({ timeout: 25000 });
  };
  const quality = async (area) => {
    await land(p, 'Kalite Merkezi');
    await choose(p.getByRole('combobox', { name: new RegExp('^' + area + ' alanı') }).first(), /^Kalite$/);
  };
  const validOption = async (el) => {
    const option = el.locator('option:not([value=""])').first();
    await option.waitFor({ state: 'attached' });
    await el.selectOption(await option.getAttribute('value'));
  };
  await check('01', 'olumlu', 'Portal oturumu kontrollü dokümanlara taşınır', p, async () => {
    await land(p, 'Kontrollü dokümanlar');
    await expect(p.locator('main')).toContainText('Hat ölçüm ve kalibrasyon kaydı');
    assert.ok(!new URL(p.url()).hash.includes('erp-sso'));
  });
  await check('02', 'olumsuz', 'Boş yüklemede FileHub gönderme düğmesi kapalıdır', p, async () => {
    await click(p, 'Belge Yükle');
    await expect(button(d, 'Yükle ve işle')).toBeDisabled();
  });
  const setType = async () => {
    await d.getByRole('combobox', { name: 'Belge türü *', exact: true }).fill('Kalite sertifikası');
    await d
      .getByRole('listbox', { name: 'Belge türü seçenekleri' })
      .getByRole('option', { name: 'Kalite sertifikası', exact: true })
      .click();
  };
  await check('03', 'olumsuz', 'PDF uzantılı metin dosyası içerik kontrolünde reddedilir', p, async () => {
    await choose(field(d, 'spaceId'), /^Kalite(?: ·|$)/);
    await field(d, 'file').setInputFiles({
      name: 'saha.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('Bu bir metin dosyasıdır.'),
    });
    await field(d, 'title').fill(title);
    await setType();
    await click(d, 'Yükle ve işle');
    await expect(d.getByRole('alert')).toContainText('Dosyanın içeriği uzantısıyla uyuşmuyor');
    await click(d, 'Vazgeç');
  });
  await check(
    '04',
    'olumlu',
    'Gerçek dosya yüklenir, taslak ve aranabilir sürüm ekranda görülür',
    p,
    async () => {
      await click(p, 'Belge Yükle');
      await choose(field(d, 'spaceId'), /^Kalite(?: ·|$)/);
      await field(d, 'file').setInputFiles({
        name: 'saha-' + tag + '.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Kalite sertifikası. ' + token),
      });
      await field(d, 'title').fill(title);
      await setType();
      await click(d, 'Yükle ve işle');
      const detail = p.getByRole('dialog', { name: title });
      await expect(detail).toBeVisible({ timeout: 60000 });
      await expect(detail.locator('.dms-pill')).toContainText('Taslak');
      await detail.getByRole('tab', { name: /Sürümler/ }).click();
      await expect(detail.locator('.dms-version-card').first()).toContainText('Aranabilir', {
        timeout: 60000,
      });
      await capture(p, 'filehub-surum');
      await click(detail, 'Kapat');
      await p.getByLabel('Ara', { exact: true }).fill(token);
      await expect(p.getByText(title, { exact: true }).first()).toBeVisible();
    },
  );
  await check(
    '05',
    'olumsuz',
    'Eşleşmeyen aramada sonuç yok; arama temizlenince belgeler görünür',
    p,
    async () => {
      const search = p.getByLabel('Ara', { exact: true });
      await search.fill('olmayan' + tag);
      await expect(p.getByText('Aramanıza uygun belge bulunamadı')).toBeVisible();
      await search.fill('');
      await expect(p.getByText(title, { exact: true }).first()).toBeVisible();
    },
  );
  const folder = 'Klasör ' + tag,
    file = 'saha-' + tag + '.txt',
    renamed = 'saha-kapali-' + tag + '.txt';
  await check(
    '06',
    'olumlu',
    'Ortak alanda klasör oluşturulur ve gerçek metin dosyası yüklenir',
    p,
    async () => {
      await land(p, 'Ortak alanlar');
      await p
        .locator('button.space-card')
        .filter({ has: p.getByText('Kalite', { exact: true }) })
        .first()
        .click();
      await p.getByRole('tab', { name: 'Dosyalar', exact: true }).click();
      await click(p, 'Yeni Klasör');
      await field(d, 'name').fill(folder);
      await click(d, 'Oluştur');
      await expect(p.locator('.file-table')).toContainText(folder);
      await p
        .locator('input[type=file][multiple]')
        .setInputFiles({ name: file, mimeType: 'text/plain', buffer: Buffer.from('Dosya ' + tag) });
      await expect(p.locator('.file-table')).toContainText(file);
      await expect(p.locator('.upload-panel-head')).toContainText('1/1 tamamlandı');
    },
  );
  await check(
    '22',
    'olumsuz',
    'Tamamlanmış yükleme sayfa yenilendiğinde devam ettirme sırasına dönmez',
    p,
    async () => {
      await p.reload();
      await p.getByRole('link', { name: /Meditech çalışma alanı/ }).waitFor();
      await p
        .locator('aside')
        .getByRole('button', { name: /^Ortak Alanlar/ })
        .first()
        .click();
      await p
        .locator('button.space-card')
        .filter({ has: p.getByText('Kalite', { exact: true }) })
        .first()
        .click();
      await p.getByRole('tab', { name: 'Dosyalar', exact: true }).click();
      await expect(p.locator('.file-table')).toContainText(file);
      await expect(p.locator('.upload-panel')).toHaveCount(0);
    },
  );
  await check(
    '07',
    'olumlu',
    'Ortak alan dosyası yeniden adlandırılır, silme iptalinde korunur',
    p,
    async () => {
      await p.locator('.file-table tr').filter({ hasText: file }).getByTitle('Yeniden adlandır').click();
      await field(d, 'name').fill(renamed);
      await click(d, 'Kaydet');
      await expect(p.locator('.file-table')).toContainText(renamed);
      await p.locator('.file-table tr').filter({ hasText: renamed }).getByTitle('Çöp kutusuna taşı').click();
      await click(d, 'Vazgeç');
      await expect(p.locator('.file-table')).toContainText(renamed);
    },
  );
  await check(
    '08',
    'olumlu',
    'Onaylanan taşıma yalnızca seçilen test dosyasını listeden kaldırır',
    p,
    async () => {
      await p.locator('.file-table tr').filter({ hasText: renamed }).getByTitle('Çöp kutusuna taşı').click();
      await click(d, 'Çöp Kutusuna Taşı');
      await expect(p.locator('.file-table')).not.toContainText(renamed);
      await expect(p.locator('.file-table')).toContainText(folder);
    },
  );
  await check('09', 'olumsuz', 'Yerel belgelerde Gmail aktarımı kapalı ve açıklamalıdır', p, async () => {
    await land(p, 'Belge kabulü');
    await expect(button(p, 'Gmail eklerini al ve işle')).toBeDisabled();
    await expect(p.locator('main')).toContainText(/Gmail.*kapalı/);
  });
  await check(
    '10',
    'olumlu',
    'Kararsız belge kabulde bekler, kullanıcı hedefi seçince merkezde bulunur',
    p,
    async () => {
      const basename = 'gelen-' + tag;
      await p.getByLabel('Belge kabul dosyası').setInputFiles({
        name: basename + '.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Yönü kullanıcı tarafından belirlenecek deneme ' + tag),
      });
      const card = p.locator('.dms-version-card').filter({ hasText: basename });
      await expect(card).toContainText('Kontrol gerekli', { timeout: 60000 });
      await card.getByLabel('Doğrulanan belge türü').selectOption('Yazışma');
      await choose(card.getByLabel('Hedef alan'), /^Kalite$/);
      await click(card, 'Türü doğrula ve yönlendir');
      await expect(card).toHaveCount(0);
      await land(p, 'Kontrollü dokümanlar');
      await p.getByLabel('Ara', { exact: true }).fill(basename);
      await expect(p.locator('.dms-table')).toContainText(basename);
    },
  );
  await check('11', 'olumlu', 'DÖF kartı ve denetim bulgusunun içeriği açılır', p, async () => {
    await quality('Denetim');
    await p
      .getByRole('button', { name: /DÖF-.*Ölçüm etiketi/ })
      .first()
      .click();
    await expect(p.getByText('Kontrol periyodu kayda alınmamış.').first()).toBeVisible();
    await quality('Denetim');
    await p
      .getByRole('button', { name: /Hat bakım iç denetimi/ })
      .first()
      .click();
    await expect(p.locator('main')).toContainText('Hat ölçüm ekipmanı');
  });
  await check('12', 'olumsuz', 'Boş denetim soru listesi yayımlanamaz', p, async () => {
    await quality('Denetim');
    await click(p, 'Yeni soru listesi');
    await click(p, 'Sürüm 1 yayımla');
    await expect(p.getByLabel('Liste adı')).toBeVisible();
    await expect(p.locator('input[name=title]:invalid,textarea:invalid').first()).toBeVisible();
  });
  await check('13', 'olumlu', 'Denetim soru listesi iki soruyla v1 olarak yayımlanır', p, async () => {
    await p.getByLabel('Liste adı').fill('Kontrol listesi ' + tag);
    await p.getByLabel(/^Sorular/).fill('Alan incelendi mi?\nKayıtlar tam mı?');
    await click(p, 'Sürüm 1 yayımla');
    await expect(p.getByRole('heading', { name: 'Kontrol listesi ' + tag + ' · Sürüm 1' })).toBeVisible();
  });
  await check('14', 'olumsuz', 'Müşteri bilgisi eksik şikâyet kaydedilemez', p, async () => {
    await quality('Şikâyet');
    await click(p, 'Yeni şikâyet');
    await click(p, 'Şikâyeti kaydet');
    await expect(p.locator('input[name=company]:invalid')).toBeVisible();
  });
  await check('15', 'olumlu', 'Müşteri şikâyeti ilgili sorumluya atanarak kaydedilir', p, async () => {
    for (const [label, value] of [
      ['Müşteri firması', 'Örnek firma'],
      ['Proje veya ürün referansı', 'K-' + tag],
      ['Şikâyet başlığı', 'Örnek gecikme ' + tag],
      ['Şikâyetin açıklaması', 'Yapay kayıt, inceleme bekliyor.'],
      ['Şikâyetin alındığı tarih', '2026-12-10'],
      ['Son yanıt tarihi', '2026-12-15'],
    ])
      await p.getByLabel(label, { exact: true }).fill(value);
    await validOption(p.getByLabel('Şikâyet sorumlusu'));
    await validOption(p.getByLabel('Çözüm ekibi'));
    await click(p, 'Şikâyeti kaydet');
    await expect(p.getByRole('heading', { name: new RegExp('Örnek gecikme ' + tag) })).toBeVisible();
    await expect(button(p, 'Doğrudan çöz')).toBeDisabled();
  });
  await check('16', 'olumsuz', 'Seri numarası olmayan cihazın kaydı engellenir', p, async () => {
    await quality('Cihaz');
    await click(p, 'Cihaz ekle');
    await p.getByLabel('Cihaz adı', { exact: true }).fill('Örnek ölçer ' + tag);
    await click(p, 'Cihazı kaydet');
    await expect(p.locator('input[name=serial]:invalid')).toBeVisible();
  });
  await check('17', 'olumlu', 'Ölçü birimi, toleranslar ve sahibi ile cihaz kaydı açılır', p, async () => {
    for (const [label, value] of [
      ['Seri numarası', 'TK-' + tag],
      ['Cihaz konumu', 'Örnek atölye'],
      ['Ölçü birimi', 'Nm'],
      ['Alt ölçüm limiti', '9.5'],
      ['Üst ölçüm limiti', '10.5'],
      ['Kalibrasyon aralığı (gün)', '30'],
      ['İlk kalibrasyon tarihi', '2026-12-10'],
    ])
      await p.getByLabel(label, { exact: true }).fill(value);
    await validOption(p.getByLabel('Cihaz sorumlusu'));
    await click(p, 'Cihazı kaydet');
    await expect(p.getByRole('heading', { name: 'Örnek ölçer ' + tag + ' · TK-' + tag })).toBeVisible();
  });
  await check('18', 'olumsuz', 'Zorunlu kodu boş tedarikçi kaydedilemez', p, async () => {
    await quality('Tedarikçi');
    await click(p, 'Tedarikçi ekle');
    await p.getByLabel('Tedarikçi adı').fill('Örnek Tedarik ' + tag);
    await click(p, 'Tedarikçiyi kaydet');
    await expect(p.locator('input[name=code]:invalid')).toBeVisible();
  });
  await check('19', 'olumlu', 'Tedarikçi oluşturulur ve detayında doğru kod görüntülenir', p, async () => {
    await p.getByLabel('Tedarikçi kodu').fill('T-' + tag);
    await click(p, 'Tedarikçiyi kaydet');
    await expect(p.getByRole('heading', { name: new RegExp('Örnek Tedarik ' + tag) })).toBeVisible();
    await capture(p, 'tedarikci');
  });
  await check(
    '20',
    'olumsuz',
    'Çalışan FileHub oturumunda yönetim ve kullanıcı listesi açılmaz',
    member,
    async () => {
      await land(member, 'Kontrollü dokümanlar');
      await expect(member.getByRole('heading', { name: 'Belgeleriniz, tek bir yerde.' })).toBeVisible();
      for (const name of ['Kullanıcılar', 'Roller ve Yetkiler', 'Sistem Durumu'])
        await expect(button(member.locator('aside'), name)).toHaveCount(0);
    },
  );
  await check(
    '21',
    'olumlu',
    'FileHub bağlantısı aynı kullanıcının Meditech oturumuna döner',
    member,
    async () => {
      await member.getByRole('link', { name: /Meditech çalışma alanı/ }).click();
      await expect(main(member)).toContainText('Kontrollü dokümanlar');
      assert.equal(new URL(member.url()).origin, portal);
      await expect(member.getByRole('button', { name: 'Hesap menüsü' })).toContainText('Emre Yılmaz');
    },
  );
}
