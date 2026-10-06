/** Capture only synthetic training screens on a separately started stack.
 * Never point this script at production or the user's normal local database.
 * Runtime: bundled Node + bundled Playwright, actual application DOM unchanged
 * except for numbered annotation overlays immediately before each screenshot.
 */
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
const runtimeRequire = createRequire(process.env.FILEHUB_ARTIFACT_PACKAGES + '/runtime.cjs');
const { chromium, request } = runtimeRequire('playwright');
const baseURL = process.env.FILEHUB_TRAINING_URL || 'http://localhost:3045';
if (new URL(baseURL).hostname !== 'localhost' || new URL(baseURL).port !== '3045') throw new Error('Dedicated localhost:3045 training stack required');
const out = path.resolve('docs/user-guide/assets/training');
await mkdir(out, { recursive: true });
const password = 'TrainingOnly!2026Pass';
const context = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
const login = await context.post('/api/auth/login', { data: { username: 'admin', password: 'LocalAdmin!2026Start' } });
if (!login.ok()) throw new Error('Synthetic admin login failed');
const { csrfToken } = await login.json();
const headers = { 'x-csrf-token': csrfToken };
async function post(url, data) {
  const response = await context.post(url, { data, headers });
  if (!response.ok()) throw new Error(`${url}: ${response.status()} ${await response.text()}`);
  return response.status() === 204 ? null : response.json();
}
async function createUser(username, displayName) {
  const existing = (await (await context.get('/api/access/users')).json()).find(x=>x.username===username);
  if (existing) return existing;
  const u = await post('/api/admin/users', { username, displayName, email: `${username}@egitim.example`, password, role: 'USER', quotaBytes: String(20 * 1024 ** 3) });
  const c = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
  const l = await c.post('/api/auth/login', { data: { username, password } });
  const j = await l.json();
  const r = await c.post('/api/auth/password', { data: { currentPassword: password, newPassword: 'TrainingReady!2026Pass' }, headers: { 'x-csrf-token': j.csrfToken } });
  if (!r.ok()) throw new Error(await r.text());
  await c.dispose(); return u;
}
const elif = await createUser('egitim.elif', 'Elif Yılmaz');
await createUser('egitim.mert', 'Mert Demir');
const priorSpaces = await (await context.get('/api/spaces')).json();
const setup = priorSpaces.some(x=>x.kind==='INTAKE') ? { intake: priorSpaces.find(x=>x.kind==='INTAKE') } : await post('/api/dms/departments', { names: ['İnsan Kaynakları', 'Demiryolu Teknik Ofis'], quotaBytes: String(2 * 1024 ** 3) });
const spaces = await (await context.get('/api/spaces')).json();
const ik = spaces.find(s => s.department === 'İnsan Kaynakları');
const to = spaces.find(s => s.department === 'Demiryolu Teknik Ofis' && s.kind==='SHARED');
const intake = setup.intake;
const existingTypes = await (await context.get('/api/admin/dms/document-types')).json();
const type = existingTypes.find(x=>x.name==='Hat ölçüm raporu') || await post('/api/admin/dms/document-types', { name: 'Hat ölçüm raporu', fields: [
  { key: 'hat_kesimi', label: 'Hat kesimi', kind: 'TEXT', required: true, maxLength: 100 },
  { key: 'km', label: 'Kilometre bilgisi', kind: 'TEXT', required: true, maxLength: 100 },
  { key: 'olcum_tarihi', label: 'Ölçüm tarihi', kind: 'DATE', required: true },
] });
if (!(await (await context.get('/api/admin/dms/document-codes')).json()).some(x=>x.typeId===type.id)) await post('/api/admin/dms/document-codes', { name: 'Teknik Ofis rapor kodu', typeId: type.id, configuration: { segments: [{ kind: 'LITERAL', value: 'TO' }, { kind: 'YEAR' }, { kind: 'SEQUENCE', width: 3 }], separator: '-', startAt: 1, manualPolicy: 'ALLOW', requireManualReason: true } });
if (!(await (await context.get('/api/admin/dms/retention-policies')).json()).policies.some(x=>x.typeId===type.id)) await post('/api/admin/dms/retention-policies', { name: 'Teknik rapor eğitim politikası', typeId: type.id, active: false, rule: { basis: 'DOCUMENT_DATE', disposition: 'REVIEW', retentionDays: 365, requiredApprovals: 2 } });
async function upload(spaceId, title, number, content, extra = {}) {
  const existing = (await (await context.get('/api/dms/documents')).json()).documents.find(x=>x.number===number);
  if (existing) return existing;
  const r = await context.post('/api/dms/documents', { headers, multipart: { spaceId, metadata: JSON.stringify({ title, number, type: 'Diğer', confidentiality: 'INTERNAL', ...extra }), file: { name: `${number}.txt`, mimeType: 'text/plain', buffer: Buffer.from(content) } } });
  if (!r.ok()) throw new Error(await r.text()); return r.json();
}
const techTitle = 'Hat kesimi A saha ölçüm raporu';
const tech = await upload(to.id, techTitle, 'TO-2026-001', 'Hat kesimi A\nKilometre: 12+450\nÖlçüm tarihi: 06.10.2026\nSaha ölçümü kontrol edilmek üzere Teknik Ofise sunulur.', { numberReason: 'Eğitim için numaralı örnek kayıt', type: type.name, typeSchemaId: type.schema.id, dynamicMetadata: { hat_kesimi: 'Hat kesimi A', km: '12+450', olcum_tarihi: '2026-10-06' }, documentDate: '2026-10-06', tags: 'hat-a, ölçüm', notes: 'Kontrol listesiyle birlikte incelenecek.' });
await upload(ik.id, 'Yeni çalışan oryantasyon kontrol listesi', 'IK-ORY-001', 'Oryantasyon adımları\nHesap açılışı, birim tanıtımı, eğitim planı.');
const inboxDoc = await upload(intake.id, 'Teknik Ofise gelen saha notu', 'KABUL-001', 'Gelen yazı. Hat A çalışma sahasına ait gözlem açıklaması.');
if (!(await (await context.get(`/api/dms/documents/${inboxDoc.id}`)).json()).grants.some(x=>x.user.id===elif.id)) await post(`/api/dms/documents/${inboxDoc.id}/grants`, { userId: elif.id, permissions: ['document.view','document.download'], clearance: 2, reason: 'Yalnız bu gelen belgeyi incelemesi için' });
const membersResponse = await context.get(`/api/spaces/${to.id}/members`);
if (!membersResponse.ok()) throw new Error(`Training members: ${membersResponse.status()} ${await membersResponse.text()}`);
if (!(await membersResponse.json()).some(x=>x.user.id===elif.id)) await post(`/api/spaces/${to.id}/members`, { userId: elif.id, role: 'VIEWER' });
const browser = await chromium.launch({ headless: true, executablePath: process.env.FILEHUB_CHROMIUM_PATH || '/Applications/Opera.app/Contents/MacOS/Opera' });
const bc = await browser.newContext({ baseURL, viewport: { width: 1360, height: 1000 }, deviceScaleFactor: 2, locale: 'tr-TR', timezoneId: 'Europe/Istanbul' });
const page = await bc.newPage();
// Production has no development login hints. Only their request is disabled here;
// form fields and application functionality are the actual deployed UI.
await page.route('**/api/auth/dev-login-hint', r => r.fulfill({ status: 404, body: '{}' }));
const onlyScreen = process.env.FILEHUB_TRAINING_SCREEN || '';
const inventory = onlyScreen ? JSON.parse(await readFile(path.join(out, 'screen-inventory.json'), 'utf8')).filter(x => x.name !== onlyScreen) : [];
async function snap(name, marks = [], target = page) {
  if (onlyScreen && name !== onlyScreen) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  for (const toast of await page.locator('.toast button').all()) { if (await toast.isVisible()) await toast.click(); }
  const bounds = [];
  for (const [label, locator] of marks) {
    if (await locator.count() && await locator.first().isVisible()) {
      const b = await locator.first().boundingBox(); if (b) bounds.push({ label, ...b });
    }
  }
  await page.evaluate(boxes => {
    document.querySelectorAll('[data-training-mark]').forEach(x => x.remove());
    for (const b of boxes) {
      const el = document.createElement('div'); el.dataset.trainingMark = '1';
      Object.assign(el.style, { position: 'fixed', left: `${b.x-3}px`, top: `${b.y-3}px`, width: `${b.width+6}px`, height: `${b.height+6}px`, border: '2px solid #184B78', borderRadius: '4px', zIndex: '2147483647', pointerEvents: 'none' });
      const tag = document.createElement('span'); tag.textContent = b.label;
      Object.assign(tag.style, { position: 'absolute', right: '3px', top: '3px', color: 'white', background: '#184B78', border: '2px solid white', borderRadius: '100%', minWidth: '23px', height: '23px', font: 'bold 13px Arial', display: 'grid', placeItems: 'center' });
      el.append(tag); document.body.append(el);
    }
  }, bounds);
  await target.screenshot({ path: path.join(out, `${name}.png`) });
  inventory.push({ name, marks: bounds.map(x => x.label), controls: await target.locator('button,input,select,textarea,summary,a').evaluateAll(es => es.filter(e=>e.getClientRects().length).map(e=>({ tag:e.tagName, text:e.innerText||'', name:e.name||'', label:e.getAttribute('aria-label')||e.closest('label')?.innerText||'', required:e.required||false, disabled:e.disabled||false, type:e.type||'' }))) });
  await page.evaluate(() => document.querySelectorAll('[data-training-mark]').forEach(x => x.remove()));
  console.log(`Captured ${name}`);
}
const button = name => page.getByRole('button', { name, exact: true });
const tab = name => page.getByRole('tab', { name, exact: true });
async function nav(name) { await page.locator('.sidebar button').filter({has:page.getByText(name,{exact:true})}).first().click(); await page.waitForTimeout(350); }
async function close() { await page.getByRole('dialog').last().getByRole('button', {name:'Pencereyi kapat',exact:true}).click(); }
await page.goto('/'); await page.getByPlaceholder('ornek@buray.com').waitFor();
await snap('01-giris', [['1',page.locator('input[name=username]')],['2',page.locator('input[name=password]')],['3',button('Giriş Yap')]]);
await page.getByPlaceholder('ornek@buray.com').fill('admin'); await page.getByPlaceholder('••••••••••••').fill('LocalAdmin!2026Start'); await button('Giriş Yap').click(); await page.getByRole('heading',{name:/Günaydın/}).waitFor();
await snap('02-genel-bakis', [['1',page.locator('.main-nav')],['2',page.getByLabel('Ara',{exact:true})],['3',button('Bildirimler')],['4',page.locator('.space-card').first()]]);
await button('Ortak Alan Oluştur').first().click();
await snap('03-alan-olustur', [['1',page.locator('input[name=name]')],['2',page.locator('fieldset')],['3',page.locator('input[name=quotaGb]')]],page.getByRole('dialog')); await close();
await nav('Ortak Alanlar'); await page.locator('.space-card').filter({has:page.getByRole('heading',{name:'Demiryolu Teknik Ofis',exact:true})}).click();
if (!(await (await context.get(`/api/spaces/${to.id}/files?path=`)).json()).some(x=>x.name==='Saha ölçümleri')) { await button('Yeni Klasör').click(); await page.locator('input[name=name]').fill('Saha ölçümleri'); await button('Oluştur').click(); }
await page.locator('.file-table').waitFor();
await snap('04-dosyalar', [['1',page.locator('.space-tabs')],['2',button('Dosya Yükle')],['3',button('Yeni Klasör')],['4',page.locator('.file-table')]]);
await tab('Üyeler ve İzinler').click(); await snap('05-uyeler', [['1',button('Üye Ekle')],['2',page.locator('.member-table')]]);
await button('Üye Ekle').click(); await snap('06-uye-ekle', [['1',page.locator('select[name=userId]')],['2',page.locator('select[name=role]')]],page.getByRole('dialog')); await close();
await tab('Paylaşımlar').click(); await button('Bağlantı Oluştur').click(); await snap('07-paylasim', [['1',page.locator('input[name=password]')],['2',page.locator('input[name=expiresOn]')],['3',page.locator('.share-options')]],page.getByRole('dialog')); await close();
await tab('Alan Ayarları').click(); await snap('08-alan-ayarlari', [['1',page.locator('.space-settings-form')]]);
await nav('Belge Merkezi'); await page.locator('.dms-table tbody tr').first().waitFor();
await snap('09-belge-merkezi', [['1',page.locator('.dms-toolbar')],['2',page.locator('.dms-filters')],['3',button('Belge Yükle')],['4',page.locator('.dms-table')]]);
await button('Belge Yükle').click(); const up=page.getByRole('dialog',{name:'Belge yükle'});
await up.locator('select[name=spaceId]').selectOption(to.id); await up.locator('input[name=file]').setInputFiles({name:'Hat-A-olcum.txt',mimeType:'text/plain',buffer:Buffer.from('Hat A ölçüm raporu')});
await up.getByRole('combobox',{name:'Belge türü *',exact:true}).fill(type.name); await up.getByRole('option',{name:type.name,exact:true}).click(); await up.locator('input[name=title]').fill('Hat A ikinci ölçüm raporu');
await up.getByLabel('Hat kesimi *').fill('Hat kesimi A');await up.getByLabel('Kilometre bilgisi *').fill('12+450');await up.getByLabel('Ölçüm tarihi *').fill('2026-10-06');
await up.locator('select[name=spaceId]').scrollIntoViewIfNeeded();
await snap('10-belge-yukle', [['1',up.locator('select[name=spaceId]')],['2',up.locator('.dms-dropzone')],['3',up.locator('input[name=title]')],['4',up.getByRole('combobox',{name:'Belge türü *',exact:true})]],up);
await up.getByRole('button',{name:'Yükle ve işle'}).scrollIntoViewIfNeeded(); await snap('11-dinamik-alanlar',[['1',up.getByLabel('Hat kesimi *')],['2',up.getByLabel('Kilometre bilgisi *')],['3',up.getByLabel('Ölçüm tarihi *')],['4',up.getByRole('button',{name:'Yükle ve işle'})]],up); await close();
await page.getByRole('button',{name:new RegExp(techTitle)}).click(); const detail=page.getByRole('dialog',{name:techTitle,exact:true}); await detail.waitFor();
await snap('12-belge-detayi', [['1',detail.locator('.dms-detail-tabs')],['2',detail.locator('.dms-preview')]] ,detail);
for(const [name,file] of [['Belge bilgileri','13-belge-bilgileri'],['Sürümler (1)','14-surumler'],['Onay geçmişi','15-onay-gecmisi'],['Görüşler','16-gorusler'],['Erişim','17-belge-erisimi'],['Saklama','18-saklama'],['İlişkiler','19-iliskiler']]) {
  await detail.getByRole('tab',{name,exact:true}).click(); await snap(file, [['1',detail.locator('[role=tabpanel]:visible')]],detail);
}
await close();
await button('Belge türlerini yönet').click(); const tm=page.getByRole('dialog');await tm.getByLabel('Yönetilecek tür').selectOption(type.id);await snap('20-tur-yonetimi',[['1',tm.getByLabel('Yönetilecek tür')],['2',tm.getByLabel('Tür adı',{exact:true})],['3',tm.getByLabel('Alan 1 anahtarı',{exact:true})]],tm);await close();
await button('Belge kodlarını yönet').click();const cm=page.getByRole('dialog'); await cm.getByLabel('Yönetilecek kod şeması').locator('option').filter({hasText:'Teknik Ofis rapor kodu'}).waitFor({state:'attached'}); const codeOptions=await cm.getByLabel('Yönetilecek kod şeması').locator('option').allTextContents();await cm.getByLabel('Yönetilecek kod şeması').selectOption({label:codeOptions.find(x=>x.includes('Teknik Ofis rapor kodu'))});await page.waitForTimeout(200);await snap('21-kod-yonetimi',[['1',cm.getByLabel('Manuel numara politikası')],['2',cm.getByLabel('Segment 1 türü')]],cm);await close();
await button('Saklama politikalarını yönet').click();await snap('22-saklama-politikasi',[['1',page.getByLabel('Süre başlangıcı')],['2',page.getByLabel('Saklama yaklaşımı')],['3',page.getByLabel('Gerekli farklı onaylayan sayısı')]],page.getByRole('dialog'));await close();
await nav('Belge Kabul'); await page.getByRole('heading',{name:'Kontrol / işleme bekleyen belgeler'}).waitFor(); await snap('23-belge-kabul',[['1',button('Tür ve belge bilgileriyle yükle')],['2',page.getByLabel('Belge kabul dosyası')],['3',page.getByRole('heading',{name:'Yönlendirme kuralları'})]]);
await button('Türü doğrula ve yönlendir').scrollIntoViewIfNeeded();
const routeCard = page.getByRole('button',{name:'Teknik Ofise gelen saha notu',exact:true}).locator('xpath=ancestor::div[contains(@class,"dms-version-card")]');
await snap('24-kabul-yonlendirme',[['1',routeCard.getByLabel('Doğrulanan belge türü')],['2',routeCard.locator('select').nth(1)],['3',routeCard.getByRole('button',{name:'Türü doğrula ve yönlendir',exact:true})]],routeCard);
await nav('Kullanıcılar');await snap('25-kullanicilar',[['1',page.locator('.management-filters')],['2',button('Yeni Kullanıcı')],['3',page.locator('.users-table')]]);
await button('Yeni Kullanıcı').click();await snap('26-kullanici-olustur',[['1',page.locator('input[name=displayName]')],['2',page.locator('input[name=username]')],['3',page.locator('select[name=role]')]],page.getByRole('dialog'));await close();
await nav('Roller ve Yetkiler');
for(const [name,file] of [['Roller','27-roller'],['Atamalar','28-atamalar'],['İstisnalar','29-istisnalar'],['Vekaletler','30-vekaletler'],['İş akışları','31-is-akislari'],['Birimler','32-birimler']]) {
  await tab(name).click();
  if(name==='İş akışları') await page.locator('.access-list button').filter({hasText:'Standart onay akışı'}).click();
  await snap(file,[['1',page.getByRole('tablist')],['2',page.locator('form').first()]]);
}
await nav('Sistem Durumu');await snap('33-sistem-durumu',[['1',button('Kontrol Et')],['2',page.locator('.service-grid')]]);
await nav('Ayarlar');await snap('34-ayarlar',[['1',button('Diğer oturumları kapat')],['2',page.getByRole('heading',{name:'Belge Merkezi',exact:true})]]);
await page.locator('.system-settings-form').scrollIntoViewIfNeeded();await snap('35-sistem-ayarlari',[['1',page.locator('.system-settings-fields')]]);
await nav('Aktivite');await snap('36-aktivite',[['1',page.getByLabel('Sonuç')],['2',button('CSV Dışa Aktar')]]);
await nav('Arşivler');await snap('37-arsivler',[['1',button('Yenile')]]);
await button('Bildirimler').click();await snap('38-bildirimler',[['1',page.getByLabel('Yalnız okunmamış')],['2',page.getByRole('group',{name:'Bildirim tercihleri'})]],page.getByRole('dialog'));await close();
await page.locator('.profile-chip').click();await page.getByPlaceholder('ornek@buray.com').fill('egitim.elif');await page.getByPlaceholder('••••••••••••').fill('TrainingReady!2026Pass');await button('Giriş Yap').click();await page.getByRole('heading',{name:/Günaydın/}).waitFor();
await nav('Belge Kabul');await page.getByText('Bu alanda yalnızca belge yetkinizin kapsadığı kayıtları görüyorsunuz.',{exact:false}).waitFor();await snap('39-belgeye-ozel-kabul',[['1',page.getByText('Bu alanda yalnızca belge yetkinizin kapsadığı kayıtları görüyorsunuz.',{exact:false})],['2',button('Teknik Ofise gelen saha notu')]]);
await writeFile(path.join(out,'screen-inventory.json'),JSON.stringify(inventory,null,2)+'\n');
await bc.close();await browser.close();await context.dispose();
