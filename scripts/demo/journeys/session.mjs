export default async function session({
  assert,
  expect,
  run,
  pages,
  pageFor,
  go,
  login,
  field,
  click,
  main,
  button,
  capture,
  tag,
}) {
  const p = await pageFor();
  const phone = await pageFor(true);
  await run('AUTH-05', 'olumlu', 'Giriş formu ve başlıklar beş ekran boyutuna sığar', p, async () => {
    for (const [page, width, height] of [
      [p, 1440, 900], [p, 1024, 768], [p, 768, 1024], [phone, 390, 844], [phone, 320, 568],
    ]) {
      await page.setViewportSize({ width, height });
      await go(page, '/');
      const submit = button(page, 'Oturum aç');
      await expect(submit).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(submit).toBeInViewport({ ratio: 1 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      const card = await page.getByRole('region', { name: 'Oturum aç', exact: true }).boundingBox();
      const intro = await page.getByRole('region', { name: 'Kurumsal çalışma alanı' }).boundingBox();
      assert.ok(card && intro);
      if (width <= 760) assert.ok(card.y + card.height <= intro.y);
      else assert.ok(intro.x + intro.width <= card.x);
      if (width === 1440 || width === 390) await capture(page, width === 1440 ? 'giris-masaustu' : 'giris-mobil');
    }
    await p.setViewportSize({ width: 1440, height: 960 });
    await phone.setViewportSize({ width: 390, height: 844 });
  });
  await run('AUTH-01', 'olumsuz', 'Boş giriş formu alan hatalarını gösterir', p, async () => {
    await go(p, '/');
    await click(p, 'Oturum aç');
    await expect(p.getByText('Geçerli bir e-posta girin.', { exact: true })).toBeVisible();
    await expect(p.getByText('Parolanızı girin.', { exact: true })).toBeVisible();
    await expect(field(p, 'email')).toBeFocused();
    await expect(field(p, 'email')).toHaveAccessibleName('E-posta');
    await expect(field(p, 'password')).toHaveAccessibleName('Parola');
    await expect(field(p, 'email')).toHaveAccessibleDescription('Geçerli bir e-posta girin.');
    await expect(field(p, 'password')).toHaveAccessibleDescription('Parolanızı girin.');
  });
  await run('AUTH-06', 'olumsuz', 'Geçersiz e-posta klavyeyle gönderildiğinde hatalı alana dönülür', p, async () => {
    await field(p, 'email').fill('gecersiz-adres');
    await p.keyboard.press('Tab');
    await expect(field(p, 'password')).toBeFocused();
    await field(p, 'password').fill('gecersiz');
    await p.keyboard.press('Enter');
    await expect(field(p, 'email')).toBeFocused();
    await expect(field(p, 'email')).toHaveAttribute('aria-invalid', 'true');
    await expect(main(p)).toHaveCount(0);
  });
  await run('AUTH-02', 'olumsuz', 'Yanlış parola ile çalışma alanına girilemez', p, async () => {
    await field(p, 'email').fill('yanlis-' + tag + '@ornek.invalid');
    await field(p, 'password').fill('Gecersiz-ornek-73!');
    await click(p, 'Oturum aç');
    await expect(p.getByRole('alert')).toContainText('E-posta veya parola hatalı');
    await expect(main(p)).toHaveCount(0);
  });
  await run('AUTH-03', 'olumlu', 'Hesap menüsünden çıkış yapılır', p, async () => {
    await login(p, 'member');
    await click(p, 'Hesap menüsü');
    await p.getByText('Oturumu kapat', { exact: true }).click();
    await expect(button(p, 'Oturum aç')).toBeVisible();
  });
  await run('AUTH-04', 'olumsuz', 'Çıkıştan sonra yer iminden personel listesi açılamaz', p, async () => {
    await go(p, '/personel');
    await expect(button(p, 'Oturum aç')).toBeVisible();
    await expect(main(p)).toHaveCount(0);
  });
  await run('AUTH-07', 'olumlu', 'Telefonda örnek rol seçimi çalışanın ana sayfasını açar', phone, async () => {
    await phone.getByRole('combobox', { name: 'Örnek rol' }).selectOption({ label: 'Çalışan' });
    await click(phone, 'Örnek alana gir');
    await expect(phone.getByText('Merhaba Emre!', { exact: true })).toBeVisible();
    await expect(main(phone)).toContainText('Çalışan dağılımı');
  });
  const member = pages.member;
  for (const [id, path, reason, action] of [
    ['01', '/kara-liste', 'Bu bölüme erişim yetkiniz yok', 'Kayıt ekle'],
    ['02', '/sgk-sorgula', 'Bu bölüme erişim yetkiniz yok', 'Kontrol kaydet'],
    ['03', '/dokumanlar/dijital-imza', 'Bu bölüme erişim yetkiniz yok', 'İmzala'],
    ['04', '/isyerleri', 'Kurum yöneticisi yetkisi gerekir', 'İşyeri ekle'],
  ]) {
    await run(
      'ROLE-' + id,
      'olumsuz',
      'Çalışanın doğrudan adresle erişimi engellenir · ' + path,
      member,
      async () => {
        await go(member, path);
        await expect(main(member)).toContainText(reason);
        await expect(button(member, action)).toHaveCount(0);
      },
    );
  }
}
