import forge from 'node-forge';
import { randomBytes } from 'node:crypto';

function certificate(commonName, pass) {
  const keys = forge.pki.rsa.generateKeyPair(2048),
    cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01' + randomBytes(8).toString('hex');
  cert.validity.notBefore = new Date(Date.now() - 86400000);
  cert.validity.notAfter = new Date(Date.now() + 86400000);
  const attrs = [{ name: 'commonName', value: commonName }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return Buffer.from(
    forge.asn1
      .toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, cert, pass, { algorithm: '3des' }))
      .getBytes(),
    'binary',
  );
}
export default async function documents({
  assert,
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
  row,
  choose,
  tag,
  capture,
}) {
  const p = pages.editor,
    a = pages.admin,
    m = pages.member,
    d = dialog(p),
    title = 'Kabul talimatı ' + tag;
  const filename = 'talimat-' + tag + '.txt',
    bytes = Buffer.from('Örnek saha talimatı ' + tag + '\n', 'utf8');
  const check = (id, kind, name, page, fn) => run('DOC-' + id, kind, name, page, fn);
  const search = (page, term) => main(page).getByPlaceholder(/ara…/).fill(term);
  let location;
  const serial = 'Kabul Test ' + tag;
  await check('01', 'olumsuz', 'Dosya ve kategori olmadan taslak oluşmaz', p, async () => {
    await go(p, '/dokumanlar');
    await click(p, 'Yeni doküman');
    await field(d, 'revision.title').fill(title);
    await click(d, 'Taslak oluştur');
    await expect(d.getByRole('alert').first()).toBeVisible();
  });
  await check('02', 'olumsuz', '5 MB üstündeki dosya reddedilir', p, async () => {
    await field(d, 'revision.categoryId').selectOption({ index: 1 });
    await field(d, 'revision.description').fill('Örnek yerel belge');
    await d
      .locator('input[type=file]')
      .setInputFiles({
        name: 'buyuk.txt',
        mimeType: 'text/plain',
        buffer: Buffer.alloc(5 * 1024 * 1024 + 1),
      });
    await expect(d.getByRole('alert').filter({ hasText: '5 MB' })).toBeVisible();
  });
  await check('03', 'olumlu', 'Geçerli dosya yüklenir ve doğru belge ayrıntısı açılır', p, async () => {
    await d
      .locator('input[type=file]')
      .setInputFiles({ name: filename, mimeType: 'text/plain', buffer: bytes });
    await submit(p, 'Taslak oluştur');
    await search(p, title);
    await row(p, title).getByRole('link').click();
    await expect(main(p).getByRole('heading', { name: title })).toBeVisible();
    location = new URL(p.url()).pathname;
    await expect(main(p)).toContainText('Henüz yayımlanmadı');
  });
  await check(
    '04',
    'olumlu',
    'İndirilen dosyanın adı ve her baytı yüklenen dosyayla eşleşir',
    p,
    async () => {
      const downloadPromise = p.waitForEvent('download');
      await main(p)
        .getByRole('link', { name: new RegExp(filename) })
        .click();
      const dl = await downloadPromise;
      assert.equal(dl.suggestedFilename(), filename);
      const stream = await dl.createReadStream(),
        chunks = [];
      for await (const part of stream) chunks.push(part);
      assert.deepEqual(Buffer.concat(chunks), bytes);
    },
  );
  await check('05', 'olumsuz', 'Taslağı yazan editör kendi sürümünü onaylayamaz', p, async () => {
    await click(p, 'Onaya gönder');
    await submit(p, 'Onaya gönder');
    await p.reload();
    await expect(main(p)).toContainText('Onay bekliyor');
    await expect(button(p, 'Onayla ve yayımla')).toHaveCount(0);
  });
  await check('06', 'olumsuz', 'İnceleyen kişi gerekçesiz ret veremez', a, async () => {
    await go(a, location);
    await click(a, 'Reddet');
    await click(dialog(a), 'Reddet');
    await expect(dialog(a).getByRole('alert')).toBeVisible();
    await click(dialog(a), 'Vazgeç');
  });
  await check(
    '07',
    'olumlu',
    'Bağımsız inceleyici v1 sürümünü yayımlar, çalışan belgeyi okur',
    a,
    async () => {
      await click(a, 'Onayla ve yayımla');
      await submit(a, 'Onayla');
      await go(m, location);
      await expect(main(m)).toContainText(title);
      await expect(main(m).getByRole('link', { name: new RegExp(filename) })).toBeVisible();
      await expect(button(m, 'Yeni sürüm')).toHaveCount(0);
    },
  );
  await check('08', 'olumsuz', 'Çevrimiçi arşiv FTP bağlantısını kabul etmez', a, async () => {
    await go(a, '/dokumanlar/cevrimici-arsiv');
    await click(a, 'Bağlantı ekle');
    const box = dialog(a);
    await field(box, 'title').fill('Bağlantı ' + tag);
    await field(box, 'categoryId').selectOption({ index: 1 });
    await field(box, 'url').fill('ftp://ornek.invalid/talimat');
    await click(box, 'Kaydet');
    await expect(box.getByRole('alert')).toBeVisible();
  });
  await check('09', 'olumlu', 'Arşiv bağlantısı yeni sekmede doğru yerel belgeyi açar', a, async () => {
    await field(dialog(a), 'url').fill(new URL(location, a.url()).href);
    await submit(a);
    await search(a, tag);
    const wait = a.waitForEvent('popup');
    await main(a)
      .getByRole('link', { name: 'Bağlantı ' + tag })
      .click();
    const tab = await wait;
    await expect(main(tab)).toContainText(title);
    await tab.close();
  });
  await check('10', 'olumsuz', 'Belge ve alıcı seçmeden teslim kaydı açılamaz', a, async () => {
    await go(a, '/dokumanlar/teslim-edilen');
    await click(a, 'Belge teslim et');
    await click(dialog(a), 'Teslim et');
    await expect(dialog(a).getByRole('alert').first()).toBeVisible();
  });
  await check('11', 'olumlu', 'Yayımlanan sürüm çalışan hesabına teslim edilir', a, async () => {
    const box = dialog(a);
    await box.getByLabel('Yayındaki belgelerde ara').fill(title);
    await choose(box.getByLabel(/^Belge ve sürüm/), title);
    await box.getByLabel('Alıcı ara').fill('Emre');
    await choose(box.getByLabel(/^Teslim alacak kişi/), 'Emre Yılmaz');
    await field(box, 'note').fill('Elden teslim ' + tag);
    await submit(a, 'Teslim et');
    await search(a, title);
    await expect(row(a, title)).toContainText('Emre Yılmaz');
  });
  await check('12', 'olumsuz', 'Gönderen, alıcı adına teslim onayı veremez', a, async () => {
    await expect(row(a, title)).toContainText('Emre Yılmaz');
    await expect(button(row(a, title), 'Teslim aldım')).toHaveCount(0);
  });
  await check(
    '13',
    'olumlu',
    'Gerçek alıcı teslimi onaylar ve ikinci onay düğmesi kaldırılır',
    m,
    async () => {
      await go(m, '/dokumanlar/teslim-edilen');
      await search(m, title);
      await click(row(m, title), 'Teslim aldım');
      await submit(m, 'Teslim aldım');
      await m.reload();
      await expect(row(m, title)).toContainText('Teslim alındı');
      await expect(button(row(m, title), 'Teslim aldım')).toHaveCount(0);
    },
  );
  await check('14', 'olumsuz', 'Bozuk ayrık dijital imza belgeye eklenemez', a, async () => {
    await go(a, '/dokumanlar/dijital-imza');
    await search(a, title);
    await click(row(a, title), 'İmzala');
    const box = dialog(a);
    await field(box, 'mode').selectOption('p7s');
    await box
      .locator('input[type=file]')
      .setInputFiles({
        name: 'bozuk.p7s',
        mimeType: 'application/pkcs7-signature',
        buffer: Buffer.from('örnek bozuk kayıt'),
      });
    await click(box, 'İmzayı doğrula ve kaydet');
    await expect(box.locator('p.error-line')).toBeVisible();
  });
  const pass = randomBytes(18).toString('hex');
  await check('15', 'olumsuz', 'Geçerli sertifika yanlış parolayla açılamaz', a, async () => {
    const box = dialog(a);
    await field(box, 'mode').selectOption('p12');
    await box
      .locator('input[type=file]')
      .setInputFiles({
        name: 'deneme.p12',
        mimeType: 'application/x-pkcs12',
        buffer: certificate(serial, pass),
      });
    await box.getByLabel('Sertifika parolası').fill('yanlis');
    await click(box, 'İmzala ve kaydet');
    await expect(box.getByRole('alert')).toContainText('PKCS#12 dosyası açılamadı');
  });
  await check(
    '16',
    'olumlu',
    'Geçici sertifikayla imzalanan sürüm arşivde parmak iziyle doğrulanır',
    a,
    async () => {
      await dialog(a).getByLabel('Sertifika parolası').fill(pass);
      await submit(a, 'İmzala ve kaydet');
      await go(a, '/dokumanlar/e-imzali');
      await search(a, title);
      await expect(row(a, title)).toContainText(serial);
      await expect(main(a).locator('tbody tr')).toHaveCount(1);
      await row(a, title).getByText('Sertifika parmak izi').click();
      await expect(row(a, title)).toContainText('SHA-256');
      await capture(a, 'belge-imzasi');
    },
  );
  await check('17', 'olumlu', 'Doküman arşive alınır ve sürüm geçmişiyle geri getirilir', a, async () => {
    await go(a, location);
    await click(a, 'Arşivle');
    await submit(a, 'Arşivle');
    await go(a, '/dokumanlar/dijital-arsiv');
    await search(a, title);
    await row(a, title).getByRole('link').click();
    await expect(main(a)).toContainText('Sürüm geçmişi');
    await click(a, 'Arşivden çıkar');
    await submit(a, 'Arşivden çıkar');
    await go(a, location);
    await expect(main(a).getByRole('link', { name: new RegExp(filename) })).toBeVisible();
  });
}
