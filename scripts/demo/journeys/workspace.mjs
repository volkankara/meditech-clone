export default async function workspace({
  assert,
  expect,
  tag,
  run,
  pages,
  go,
  main,
  button,
  field,
  dialog,
  click,
  submit,
  choose,
  row,
}) {
  const a = pages.admin,
    member = pages.member,
    reason = 'Test izni ' + tag;
  const date = new Date(Date.now() + (365 + parseInt(tag.slice(0, 3), 16)) * 86400000)
    .toISOString()
    .slice(0, 10);
  const check = (id, kind, name, p, fn) => run('HOME-' + id, kind, name, p, fn);
  let leave;
  await check('01', 'olumlu', 'Çalışan ana sayfasından kendi personel kartını açar', member, async () => {
    await go(member, '/');
    await main(member).getByRole('link', { name: 'Personel kartım' }).click();
    await expect(main(member).getByRole('heading', { name: 'Emre Yılmaz' })).toBeVisible();
    await expect(button(member, 'Kartı düzenle')).toHaveCount(0);
  });
  await check('02', 'olumlu', 'Dağılım kartından aktif çalışan filtresine geçilir', a, async () => {
    await go(a, '/');
    await main(a).getByRole('link', { name: 'Çalışanları gör' }).click();
    assert.equal(new URL(a.url()).searchParams.get('status'), 'active');
    await expect(main(a)).toContainText('Çalışan Ara');
  });
  await check(
    '03',
    'olumsuz',
    'Geçersiz aramada onay merkezinde kayıt ve inceleme bağlantısı görünmez',
    a,
    async () => {
      await go(a, '/');
      await main(a)
        .getByRole('link', { name: /Onay merkezine git/ })
        .click();
      await main(a)
        .getByPlaceholder('Talep veya kişi ara…')
        .fill('yok-' + tag);
      await expect(main(a)).toContainText('Kayıt bulunamadı');
      await expect(main(a).getByRole('link', { name: 'İncele' })).toHaveCount(0);
    },
  );
  await check(
    '04',
    'olumlu',
    'Çalışan kendi izin talebini oluşturup karar öncesi ayrıntısını açar',
    member,
    async () => {
      await go(member, '/izinler');
      await click(member, 'İzin talebi');
      const d = dialog(member);
      await field(d, 'type').selectOption('excused');
      await field(d, 'startDate').fill(date);
      await field(d, 'endDate').fill(date);
      await field(d, 'reason').fill(reason);
      await submit(member, 'Talep oluştur');
      const r = row(member, 'Mazeret izni').filter({ hasText: 'Bekliyor' }).first();
      await r.getByRole('link').click();
      await expect(main(member)).toContainText(reason);
      leave = new URL(member.url()).pathname;
      await expect(button(member, 'Onayla')).toHaveCount(0);
    },
  );
  await check('05', 'olumsuz', 'Çakışan ikinci izin sunucu uyarısıyla engellenir', member, async () => {
    await go(member, '/izinler');
    await click(member, 'İzin talebi');
    const d = dialog(member);
    await field(d, 'startDate').fill(date);
    await field(d, 'endDate').fill(date);
    await click(d, 'Talep oluştur');
    await expect(d.getByRole('alert')).toContainText('Bu tarihlerde bekleyen veya onaylanmış bir izin var');
    await click(d, 'Vazgeç');
  });
  await check(
    '06',
    'olumlu',
    'Onay merkezinden verilen gerekçeli ret çalışanın kartına yansır',
    a,
    async () => {
      await go(a, '/onaylar');
      await a.getByLabel('Tüm işlem türleri').selectOption('leave');
      await main(a).getByPlaceholder('Talep veya kişi ara…').fill('Emre Yılmaz');
      await main(a)
        .locator('a[href="' + leave + '"]')
        .filter({ hasText: 'İncele' })
        .click();
      await expect(main(a)).toContainText(reason);
      await click(a, 'Reddet');
      await field(dialog(a), 'note').fill('Örnek vardiya planı ' + tag);
      await submit(a, 'Reddet');
      await go(member, leave);
      await expect(main(member)).toContainText('Reddedildi');
      await expect(main(member)).toContainText('Örnek vardiya planı ' + tag);
    },
  );
  await check('07', 'olumlu', 'Çalışan yeni talebi geri çeker, karar düğmesi kapanır', member, async () => {
    await go(member, '/izinler');
    await click(member, 'İzin talebi');
    const d = dialog(member);
    await field(d, 'type').selectOption('excused');
    await field(d, 'startDate').fill(date);
    await field(d, 'endDate').fill(date);
    await field(d, 'reason').fill(reason + ' iptal');
    await submit(member, 'Talep oluştur');
    await row(member, 'Mazeret izni').filter({ hasText: 'Bekliyor' }).first().getByRole('link').click();
    await expect(main(member)).toContainText(reason + ' iptal');
    await click(member, 'Talebi geri çek');
    await submit(member, 'Geri çek');
    await expect(main(member)).toContainText(/Geri çekildi|İptal edildi/);
    await expect(button(member, 'Talebi geri çek')).toHaveCount(0);
  });
  await check('08', 'olumlu', 'Bilinmeyen ekranın ardından ana sayfaya dönülebilir', a, async () => {
    await go(a, '/olmayan-ekran-' + tag);
    await expect(main(a)).toContainText('Sayfa bulunamadı');
    await a.getByRole('link', { name: 'Ana sayfa', exact: true }).first().click();
    await expect(main(a)).toContainText('Çalışan dağılımı');
  });
}
