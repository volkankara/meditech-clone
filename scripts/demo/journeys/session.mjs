export default async function session({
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
  tag,
}) {
  const p = await pageFor();
  await run('AUTH-01', 'olumsuz', 'Boş giriş formu alan hatalarını gösterir', p, async () => {
    await go(p, '/');
    await click(p, 'Oturum aç');
    await expect(p.getByText('Geçerli bir e-posta girin.')).toBeVisible();
    await expect(p.getByText('Parolanızı girin.')).toBeVisible();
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
