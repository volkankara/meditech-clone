export default async function mobile({
  expect,
  assert,
  run,
  pages,
  pageFor,
  password,
  go,
  main,
  button,
  field,
  click,
  choose,
  tag,
  capture,
}) {
  const a = pages.admin,
    member = pages.member,
    p = await pageFor(true);
  const site = 'Saha İşletmesi',
    other = 'Kabul işyeri ' + tag;
  const description = 'Kurgusal saha bildiriminde örnek levha eksik ' + tag;
  const plan = 'Örnek levhayı yerine ekle ' + tag,
    evidence = 'Fotoğrafsız sentetik teslim tutanağı ' + tag;
  const assessment = 'Yer işareti yenilenmeli ' + tag,
    verify = 'Sahadaki örnek kontrol tamamlandı ' + tag;
  const check = (id, kind, name, page, fn) => run('OPS-' + id, kind, name, page, fn);
  const selectSite = async (page, path, name) => {
    await go(page, path);
    await choose(page.getByRole('combobox', { name: 'İşyeri', exact: true }), name);
  };
  let report, activity;
  await check('01', 'olumsuz', 'İsimsiz işyeri eklenemez', a, async () => {
    await go(a, '/isyerleri');
    await click(a, 'İşyeri ekle');
    await expect(
      main(a)
        .locator('form')
        .filter({ has: a.getByLabel('İşyeri adı') })
        .locator('input:invalid'),
    ).toHaveCount(1);
  });
  await check('02', 'olumlu', 'Yeni işyeri açılır ve çalışana bu işyeri için yetki verilir', a, async () => {
    await a.getByLabel('İşyeri adı').fill(other);
    await click(a, 'İşyeri ekle');
    await expect(main(a)).toContainText('İşyeri eklendi.');
    await choose(a.getByRole('combobox', { name: 'İşyeri', exact: true }), other);
    await expect(main(a)).toContainText(other + ' için erişim');
    await choose(field(a, 'user'), 'Emre Yılmaz');
    await field(a, 'permission').selectOption('member');
    await click(a, 'Yetkiyi kaydet');
    await expect(main(a)).toContainText('Atama güncellendi.');
  });
  await check('03', 'olumsuz', 'Mobilde boş kimlik bilgileriyle giriş düğmesi kapalıdır', p, async () => {
    await go(p, '/calisan/');
    await expect(button(p, 'Giriş yap')).toBeDisabled();
  });
  await check('04', 'olumsuz', 'Mobil yanlış parola için açıklama gösterir', p, async () => {
    await p.getByTestId('email').fill('hatali-' + tag + '@ornek.invalid');
    await p.getByTestId('password').fill('Gecersiz-ornek-73!');
    await click(p, 'Giriş yap');
    await expect(p.getByRole('alert')).toContainText('E-posta veya parola hatalı');
  });
  await check('05', 'olumlu', 'Çalışan mobilde giriş yapar ve atandığı iki işyerini görür', p, async () => {
    await p.getByTestId('email').fill('member@ornek.invalid');
    await p.getByTestId('password').fill(password);
    await click(p, 'Giriş yap');
    await expect(button(p, other)).toBeVisible();
    await click(p, site);
    await expect(p.getByText('Bildirimlerim', { exact: true })).toBeVisible();
  });
  await check(
    '06',
    'olumsuz',
    'Boş bildirim gönderilemez, vazgeçilen metin listede yer almaz',
    p,
    async () => {
      await click(p, 'Ramak kala bildir');
      await expect(button(p, 'Bildirimi gönder')).toBeDisabled();
      await p.getByTestId('description').fill('Vazgeçilen deneme ' + tag);
      await click(p, 'Vazgeç');
      await expect(p.getByText('Bildirimlerim', { exact: true })).toBeVisible();
      await expect(p.getByRole('button', { name: new RegExp('Vazgeçilen deneme ' + tag) })).toHaveCount(0);
    },
  );
  await check(
    '07',
    'olumsuz',
    'Bağlantı kesildiğinde mobil form metni ve tekrar gönderme imkânı korunur',
    p,
    async () => {
      await click(p, 'Ramak kala bildir');
      await p.getByTestId('description').fill(description);
      await p.context().setOffline(true);
      try {
        await click(p, 'Bildirimi gönder');
        await expect(p.getByRole('alert')).toBeVisible();
        await expect(button(p, 'Tekrar gönder')).toBeEnabled();
        await expect(p.getByTestId('description')).toHaveValue(description);
      } finally {
        await p.context().setOffline(false);
      }
    },
  );
  await check('08', 'olumlu', 'Bağlantı gelince aynı bildirim bir kez kaydedilir', p, async () => {
    await click(p, 'Tekrar gönder');
    const heading = p.getByText(/^Bildirim #\d+$/);
    await expect(heading).toBeVisible();
    report = (await heading.innerText()).match(/\d+/)[0];
    await expect(p.getByText(description, { exact: true })).toBeVisible();
    await click(p, 'Bildirimlerime dön');
    await expect(
      p.getByRole('button', { name: new RegExp(tag) }).filter({ hasText: description }),
    ).toHaveCount(1);
  });
  await check('09', 'olumsuz', 'Başka işyerinde ilk işyerinin bildirimi görünmez', p, async () => {
    await click(p, other);
    await expect(p.getByText('Bu işyerinde henüz bildiriminiz yok.')).toBeVisible();
    await expect(p.getByText(description, { exact: true })).toHaveCount(0);
    await click(p, site);
    await p.getByRole('button', { name: new RegExp(description) }).click();
    await expect(p.getByText('Bildirim #' + report)).toBeVisible();
  });
  await check('10', 'olumsuz', 'Uzman boş değerlendirme kaydedemez', a, async () => {
    await selectSite(a, '/isg', site);
    await main(a)
      .getByRole('link', { name: new RegExp(description) })
      .click();
    await expect(main(a).getByRole('heading', { name: 'Bildirim #' + report })).toBeVisible();
    await click(a, 'Değerlendirmeyi kaydet');
    await expect(main(a).locator('textarea:invalid')).toHaveCount(1);
  });
  await check('11', 'olumlu', 'İSG değerlendirmesi çalışanın mobil detayına yansır', a, async () => {
    await a.getByLabel('İSG değerlendirmesi').fill(assessment);
    await click(a, 'Değerlendirmeyi kaydet');
    await expect(main(a).getByText(assessment, { exact: false })).toBeVisible();
    await click(p, 'Durumu yenile');
    await expect(p.getByText(assessment, { exact: true })).toBeVisible();
  });
  await check('12', 'olumsuz', 'Plansız ve terminsiz düzeltici faaliyet açılamaz', a, async () => {
    await click(a, 'Faaliyeti aç');
    await expect(main(a).locator('textarea:invalid')).toHaveCount(1);
    await expect(main(a).locator('input[type=date]:invalid')).toHaveCount(1);
  });
  await check('13', 'olumlu', 'İSG kaydından sorumluya bağlı düzeltici faaliyet açılır', a, async () => {
    await a.getByLabel('Yapılacak işlem').fill(plan);
    await choose(a.getByLabel('Sorumlu'), 'Emre Yılmaz');
    await a.getByLabel('Termin').fill('2027-04-10');
    await click(a, 'Faaliyeti aç');
    await expect(main(a).getByRole('heading', { name: /Faaliyet #/ })).toBeVisible();
    activity = new URL(a.url()).pathname;
    await expect(main(a)).toContainText('Kaynak bildirim #' + report);
    await expect(main(a)).toContainText(plan);
  });
  await check('14', 'olumsuz', 'Sorumlu boş tamamlanma kanıtı kaydedemez', member, async () => {
    await selectSite(member, '/kalite', site);
    await go(member, activity);
    await click(member, 'Kanıtı kaydet');
    await expect(main(member).locator('textarea:invalid')).toHaveCount(1);
  });
  await check('15', 'olumlu', 'Çalışan kanıtını kaydeder ve yönetici aynı kanıtı görür', member, async () => {
    await member.getByLabel('Tamamlanma kanıtı').fill(evidence);
    await click(member, 'Kanıtı kaydet');
    await expect(main(member)).toContainText(evidence);
    await a.reload();
    await expect(main(a)).toContainText(evidence);
  });
  await check(
    '16',
    'olumsuz',
    'Faaliyetin sorumlusu kendi kanıtını doğrulayıp kapatamaz',
    member,
    async () => {
      await member.reload();
      await expect(main(member)).toContainText(evidence);
      await expect(button(member, 'Doğrula ve kapat')).toHaveCount(0);
    },
  );
  await check(
    '17',
    'olumlu',
    'Bağımsız doğrulama faaliyeti kapatır ve çalışan mobilde sonucu görür',
    a,
    async () => {
      await a.getByLabel('Etkinlik kontrolü').fill(verify);
      await click(a, 'Doğrula ve kapat');
      await expect(main(a)).toContainText('Etkinlik doğrulandı');
      await expect(main(a)).toContainText(verify);
      await click(p, 'Durumu yenile');
      await expect(p.getByText('Düzeltici faaliyet kapatıldı', { exact: true })).toBeVisible();
      await capture(p, 'mobil-kapali');
    },
  );
  await check(
    '18',
    'olumlu',
    'Mobil oturum kapatılır ve yeniden yüklemede özel kayıt görünmez',
    p,
    async () => {
      await click(p, 'Oturumu kapat');
      await p.reload();
      await expect(button(p, 'Giriş yap')).toBeVisible();
      await expect(p.getByText(description)).toHaveCount(0);
    },
  );
}
