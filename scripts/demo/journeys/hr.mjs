export default async function hr({
  expect,
  run,
  pages,
  go,
  main,
  button,
  field,
  dialog,
  click,
  submit,
  employee,
  row,
  tag,
  capture,
}) {
  const p = pages.hr,
    admin = pages.admin,
    name = 'Deneme Personel ' + tag,
    code = ('KA-' + tag).toUpperCase();
  const d = dialog(p),
    m = main(p);
  const check = (id, kind, label, fn) => run('HR-' + id, kind, label, p, fn);
  const form = async (path, action) => {
    await go(p, path);
    await click(p, action);
    await expect(d).toBeVisible();
  };
  const find = async (page, pattern, q) => {
    await main(page).getByPlaceholder(pattern).fill(q);
  };
  const populate = async (mail) => {
    for (const [k, v] of Object.entries({
      fullName: name,
      code,
      email: mail,
      title: 'Saha denetçisi',
      startDate: '2026-01-05',
    }))
      await field(d, k).fill(v);
    await field(d, 'departmentId').selectOption({ index: 1 });
  };
  await check('01', 'olumsuz', 'Eksik personel kartı kaydedilemez', async () => {
    await form('/personel', 'Yeni personel');
    await click(d, 'Kaydet');
    await expect(d.getByRole('alert').first()).toBeVisible();
  });
  await check('02', 'olumlu', 'Yeni sicil numarası ile personel oluşturulur ve listede bulunur', async () => {
    await populate(tag + '@ornek.invalid');
    await submit(p);
    await find(p, /Ad, unvan/, code);
    await expect(row(p, code)).toContainText(name);
    await row(p, code).getByRole('link').click();
    await expect(m.getByRole('heading', { name, exact: true })).toBeVisible();
  });
  await check('03', 'olumlu', 'Unvan değişikliği kart yeniden açıldığında korunur', async () => {
    await click(p, 'Kartı düzenle');
    await field(d, 'title').fill('Kıdemli saha denetçisi');
    await submit(p);
    await p.reload();
    await expect(m).toContainText('Kıdemli saha denetçisi');
  });
  await check('04', 'olumsuz', 'Aynı sicille ikinci kart oluşturulamaz', async () => {
    await form('/personel', 'Yeni personel');
    await populate(tag + '-ikinci@ornek.invalid');
    await click(d, 'Kaydet');
    await expect(d.locator('p.error-line')).toBeVisible();
    await click(d, 'Vazgeç');
    await find(p, /Ad, unvan/, code);
    await expect(row(p, code)).toHaveCount(1);
  });
  await check('05', 'olumsuz', 'Bitişi başlangıçtan önce olan izin reddedilir', async () => {
    await form('/izinler', 'İzin talebi');
    await employee(d, code);
    await field(d, 'startDate').fill('2027-04-05');
    await field(d, 'endDate').fill('2027-04-04');
    await click(d, 'Talep oluştur');
    await expect(d.getByRole('alert').filter({ hasText: 'önce' })).toBeVisible();
  });
  await check('06', 'olumlu', 'Düzeltilen izin talebi listelenir ve başka oturumdan açılır', async () => {
    await field(d, 'endDate').fill('2027-04-06');
    await field(d, 'reason').fill('Kabul denemesi ' + tag);
    await submit(p, 'Talep oluştur');
    await go(admin, '/izinler');
    await find(admin, /Personel veya departman/, name);
    await row(admin, name).getByRole('link').click();
    await expect(main(admin)).toContainText('Kabul denemesi ' + tag);
  });
  await check('07', 'olumsuz', 'İzin talebi gerekçesiz reddedilemez; talep beklemede kalır', async () => {
    await click(admin, 'Reddet');
    await click(dialog(admin), 'Reddet');
    await expect(dialog(admin).getByRole('alert')).toBeVisible();
    await click(dialog(admin), 'Vazgeç');
    await expect(button(admin, 'Onayla')).toBeVisible();
  });
  await check('08', 'olumlu', 'İzin onaylanır ve kararın ardından tekrar onaylanamaz', async () => {
    await click(admin, 'Onayla');
    await submit(admin, 'Onayla');
    await admin.reload();
    await expect(main(admin)).toContainText('Onaylandı');
    await expect(button(admin, 'Onayla')).toHaveCount(0);
  });
  await check('09', 'olumsuz', 'İşe giriş süreci personelsiz başlatılamaz', async () => {
    await form('/ise-giris', 'Süreç başlat');
    await click(d, 'Süreci başlat');
    await expect(d.getByRole('alert').first()).toBeVisible();
  });
  await check('10', 'olumlu', 'İşe giriş görevini tamamlama kayıt yeniden açıldığında korunur', async () => {
    await employee(d, code);
    await field(d, 'dueDate').fill('2027-03-10');
    await submit(p, 'Süreci başlat');
    await find(p, /Personel veya departman/, name);
    await row(p, name).getByRole('button').click();
    await d.getByRole('checkbox').first().click();
    await expect(d.getByRole('checkbox').first()).toBeChecked();
    await p.keyboard.press('Escape');
    await p.reload();
    await row(p, name).getByRole('button').click();
    await expect(d.getByRole('checkbox').first()).toBeChecked();
    await p.keyboard.press('Escape');
  });
  await check('11', 'olumsuz', 'Adsız organizasyon birimi oluşturulamaz', async () => {
    await form('/organizasyon', 'Yeni birim');
    await click(d, 'Kaydet');
    await expect(d.getByRole('alert')).toBeVisible();
  });
  await check('12', 'olumlu', 'Organizasyon ağacında yeni birim aranabilir', async () => {
    await field(d, 'name').fill('Test Birimi ' + tag);
    await submit(p);
    await find(p, /Birim adı ara/, tag);
    await expect(m.getByText('Test Birimi ' + tag, { exact: true })).toBeVisible();
  });
  await check('13', 'olumsuz', 'Ters tarihli görevlendirme kaydedilemez', async () => {
    await form('/gorevlendirmeler', 'Görevlendir');
    await employee(d, code);
    await field(d, 'unit').fill('Örnek atölye');
    await field(d, 'duty').fill('Hat kontrolü ' + tag);
    await field(d, 'startDate').fill('2027-02-04');
    await field(d, 'endDate').fill('2027-02-03');
    await click(d, 'Kaydet');
    await expect(d.getByRole('alert').filter({ hasText: 'önce' })).toBeVisible();
  });
  await check('14', 'olumlu', 'Görevlendirme başlatılır ve tamamlanır', async () => {
    await field(d, 'endDate').fill('2027-02-06');
    await submit(p);
    await find(p, /Personel, görev/, tag);
    await click(row(p, tag), 'Tamamla');
    await submit(p, 'Tamamla');
    await expect(row(p, tag)).toContainText('Tamamlandı');
  });
  await check('15', 'olumsuz', 'Puantajda çalışma süresini karşılamayan tevzi reddedilir', async () => {
    await form('/puantaj', 'Puantaj ekle');
    await employee(d, code);
    await click(d, 'İş merkezi ekle');
    await field(d, 'splits.0.centre').fill('Atölye ' + tag);
    await field(d, 'splits.0.minutes').fill('60');
    await click(d, 'Kaydet');
    await expect(d.getByRole('alert').filter({ hasText: 'toplamı' })).toBeVisible();
  });
  await check(
    '16',
    'olumlu',
    '480 dakika puantaj hem günlük listede hem tevzi ekranında görünür',
    async () => {
      await field(d, 'splits.0.minutes').fill('480');
      await submit(p);
      await find(p, /Personel adı veya sicil/, code);
      await expect(row(p, name)).toContainText('Atölye ' + tag);
      await m.getByRole('link', { name: 'Tevzi', exact: true }).click();
      await find(p, /Personel adı veya sicil/, code);
      await expect(row(p, 'Atölye ' + tag)).toBeVisible();
      await expect(m.locator('tbody tr')).toHaveCount(1);
      await expect(row(p, 'Atölye ' + tag)).toContainText('8 sa');
      await capture(p, 'tevzi');
    },
  );
  await check('17', 'olumsuz', 'Kara liste formu gerekçesiz kabul edilmez', async () => {
    await form('/kara-liste', 'Kayıt ekle');
    await field(d, 'name').fill(name);
    await field(d, 'reference').fill(code);
    await click(d, 'Kaydet');
    await expect(d.getByRole('alert')).toBeVisible();
  });
  await check('18', 'olumlu', 'Gerekçeli kara liste kaydı listede açık görünür', async () => {
    await field(d, 'reason').fill('Yapay kabul verisi ' + tag);
    await submit(p);
    await find(p, /Ad soyad veya/, code);
    await expect(row(p, code)).toContainText('Açık');
  });
  await check('19', 'olumsuz', 'Kara liste kaydı gerekçesiz kapatılamaz', async () => {
    await click(row(p, code), 'Kaydı kapat');
    await click(d, 'Kaydı kapat');
    await expect(d.getByRole('alert')).toBeVisible();
  });
  await check('20', 'olumlu', 'Gerekçeyle kapatılan kara liste kaydının geçmişi korunur', async () => {
    await field(d, 'note').fill('Örnek inceleme tamamlandı');
    await submit(p, 'Kaydı kapat');
    await expect(row(p, code)).toContainText('Kapatıldı');
  });
  await check('21', 'olumsuz', 'Kaynak referansı olmayan SGK kontrolü kaydedilemez', async () => {
    await form('/sgk-sorgula', 'Kontrol kaydet');
    await employee(d, code);
    await click(d, 'Kaydet');
    await expect(d.getByRole('alert')).toBeVisible();
  });
  await check('22', 'olumlu', 'Örnek SGK kontrolünün kaynak referansı filtrelenebilir', async () => {
    await field(d, 'reference').fill(code);
    await submit(p);
    await find(p, /belge referansı/, code);
    await expect(row(p, code)).toContainText(name);
  });
}
