import { randomBytes } from 'node:crypto';
export default async function management({
  expect,
  assert,
  run,
  pages,
  go,
  main,
  click,
  button,
  field,
  choose,
  tag,
  fh,
}) {
  const p = pages.admin,
    content = p.locator('main'),
    d = p.getByRole('dialog'),
    username = 'qa.' + tag;
  const check = (id, kind, name, fn) => run('ADM-' + id, kind, name, p, fn);
  const nav = async (name) =>
    p
      .locator('aside')
      .getByRole('button', { name: new RegExp('^' + name) })
      .first()
      .click();
  await check(
    '01',
    'olumlu',
    'Yönetici FileHub genel bakış ve kullanıcı dizinine menüden ulaşır',
    async () => {
      await go(p, '/filehub');
      await click(main(p), 'Kontrollü dokümanlar ekranını aç');
      await p.waitForURL((u) => u.origin === fh);
      await nav('Genel Bakış');
      await expect(content).toContainText('Ortak Alanlar');
      await nav('Kullanıcılar');
      await p.getByLabel('Ara', { exact: true }).fill('demo.member');
      await expect(content.locator('.users-table')).toContainText('member@ornek.invalid');
    },
  );
  await check(
    '02',
    'olumsuz',
    'Bilinmeyen kullanıcı araması ve eksik hesap formu sonuç üretmez',
    async () => {
      await p.getByLabel('Ara', { exact: true }).fill('yok-' + tag);
      await expect(
        content.locator('.users-table tbody tr').filter({ hasText: 'member@ornek.invalid' }),
      ).toHaveCount(0);
      await click(p, 'Yeni Kullanıcı');
      await click(d, 'Kullanıcı Oluştur');
      await expect(d.locator('input:invalid').first()).toBeVisible();
    },
  );
  await check('03', 'olumlu', 'Yönetici yalnız bu test için yerel bir kullanıcı oluşturur', async () => {
    const input = {
      displayName: 'Örnek hesap ' + tag,
      username,
      email: username + '@ornek.invalid',
      password: randomBytes(16).toString('hex') + '!Ab',
    };
    for (const [k, v] of Object.entries(input)) await field(d, k).fill(v);
    await click(d, 'Kullanıcı Oluştur');
    await expect(p.locator('.toast')).toContainText('Kullanıcı oluşturuldu');
    await p.getByLabel('Ara', { exact: true }).fill(username);
    await expect(content.locator('.users-table tbody tr').filter({ hasText: username })).toContainText(
      input.email,
    );
  });
  await check('04', 'olumlu', 'Oluşturulan hesabın devre dışı olduğu listede doğrulanır', async () => {
    const r = content.locator('.users-table tbody tr').filter({ hasText: username });
    await click(r, 'Devre dışı bırak');
    await expect(r.locator('.status-badge.disabled')).toBeVisible();
  });
  await check('05', 'olumlu', 'Yetki, aktivite ve sistem durumu kayıtları menüden incelenir', async () => {
    for (const [name, needle] of [
      ['Roller ve Yetkiler', 'Roller'],
      ['Aktivite', 'Aktivite'],
      ['Sistem Durumu', 'Nextcloud'],
    ]) {
      await nav(name);
      await expect(content).toContainText(needle);
    }
    await expect(content.locator('.service-card').filter({ hasText: 'Nextcloud' })).toContainText(
      'Çalışıyor',
    );
    await nav('Ayarlar');
    await expect(p.getByRole('heading', { name: 'Sistem Ayarları' })).toBeVisible();
  });
  await check(
    '06',
    'olumlu',
    'Ortak alanın altı sekmesindeki örnek dosya ve üyelik bilgileri açılır',
    async () => {
      await nav('Ortak Alanlar');
      await p
        .locator('button.space-card')
        .filter({ has: p.getByText('Kalite', { exact: true }) })
        .first()
        .click();
      for (const [name, needle] of [
        ['Dosyalar', 'Vardiya-notu.txt'],
        ['Belgeler', 'Hat ölçüm ve kalibrasyon kaydı'],
        ['Üyeler ve İzinler', 'Kalite'],
        ['Etkinlik', /Sistem|Deniz|Kayıt|üyelik|başarılı/i],
        ['Paylaşımlar', 'Vardiya-notu.txt'],
        ['Alan Ayarları', 'Ortak Alan Ayarları'],
      ]) {
        await p.getByRole('tab', { name, exact: true }).click();
        await expect(p.getByRole('tabpanel')).toContainText(needle);
      }
      await nav('Arşivler');
      await expect(content).toContainText('Kalite');
    },
  );
  await check('07', 'olumsuz', 'Şablondan belge üretimi, önizleme yapılmadan onaylanamaz', async () => {
    await nav('Belge Merkezi');
    await click(p, 'Şablondan belge oluştur');
    await choose(d.getByRole('combobox', { name: 'Hedef ortak alan' }), /^Kalite(?: ·|$)/);
    await choose(d.getByRole('combobox', { name: 'Belge şablonu' }), 'Örnek saha yazısı');
    await field(d, 'title').fill('Şablon denemesi ' + tag);
    await field(d, 'company').fill('Örnek firma ' + tag);
    await expect(button(d, 'Belgeyi oluştur')).toBeDisabled();
  });
  await check('08', 'olumlu', 'Şablon önizlenir, üretilen belgenin taslak sürümü açılır', async () => {
    await click(d, 'Önizle');
    await expect(d.locator('pre')).toContainText('Örnek firma ' + tag);
    await click(d, 'Belgeyi oluştur');
    const result = p.getByRole('dialog', { name: 'Şablon denemesi ' + tag });
    await expect(result).toBeVisible({ timeout: 60000 });
    await expect(result.locator('.dms-pill')).toContainText('Taslak');
  });
}
