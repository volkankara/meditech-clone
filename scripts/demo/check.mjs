import {filehubNav, selectFilehubSection} from './filehub-ui.mjs';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {demoHome,demoPorts} from './config.mjs';
const require=createRequire(new URL('../../filehub/package.json',import.meta.url));
const {chromium,expect}=require('@playwright/test');
const ports=demoPorts(), portal='http://127.0.0.1:'+ports.portal, fh='http://localhost:'+ports.web;
const home=demoHome(), out=resolve(home,'kabul'), passwordFile=resolve(home,'demo-password.txt');
await mkdir(out,{recursive:true});
const results=[], errors=[];
const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
  (!existsSync(chromium.executablePath()) && process.platform==='win32' &&
   [process.env.PROGRAMFILES+'/Google/Chrome/Application/chrome.exe',process.env['ProgramFiles(x86)']+'/Microsoft/Edge/Application/msedge.exe'].find(existsSync)) || undefined;
const browser=await chromium.launch({executablePath,headless:true});
const context=await browser.newContext({locale:'tr-TR',timezoneId:'Europe/Istanbul',viewport:{width:1440,height:980}});
const page=await context.newPage();
page.setDefaultTimeout(12000);
page.on('pageerror',e=>errors.push(e.message));
async function check(name,fn) {
  try { await fn(); results.push({name,ok:true}); console.log('✓ '+name); }
  catch(e){results.push({name,ok:false,message:String(e.message).split('\n').slice(0,6).join('\n')});console.error('× '+name+' '+String(e.message).slice(0,180));await page.screenshot({path:out+'/hata-'+results.length+'.png'}).catch(()=>{});}
}
const main=page.locator('#main');
async function api(path) {const r=await page.request.get(portal+'/api'+path);assert.ok(r.ok(),path+' '+r.status());return r.json();}
async function visit(path,text) {
  await page.goto(portal+path);
  if (path==='/isg' || path==='/kalite') await page.getByRole('combobox',{name:'İşyeri',exact:true}).selectOption({label:'Saha İşletmesi'});
  await expect(main).toContainText(text,{timeout:15000});
  await expect(main).not.toContainText(/Sayfa bulunamadı|İşlem tamamlanamadı|Bir hata oluştu/);
}
async function fhNav(button) {
  await selectFilehubSection(page,button);
}
async function land(section) {
  await page.goto(portal+'/filehub');
  await fhNav(section);
  assert.equal(new URL(page.url()).origin,portal);
  await expect(page.getByRole('navigation',{name:'Ana menü'})).toBeVisible();
}
try {
  await check('Portal · Örnek yönetici girişi',async()=>{
    await page.goto(portal);await page.getByRole('button',{name:'Örnek alana gir'}).click();
    await expect(main).toContainText('Çalışan dağılımı',{timeout:15000});await page.screenshot({path:out+'/01-portal.png'});
  });
  for(const [path,label,content] of [
    ['/','Ana sayfa','Çalışan dağılımı'],['/onaylar','Onay merkezi','Saha operasyonları prosedürü'],
    ['/personel','Çalışan listesi','BRY-'],['/izinler','İzin talepleri','Yıllık'],['/ise-giris','İşe giriş','Ege Çelik'],
    ['/organizasyon','Departman ağacı','Bilgi Teknolojileri'],['/gorevlendirmeler','Görevlendirmeler','Hat ölçüm ekibi'],
    ['/puantaj','Puantaj','Örnek vardiya'],['/puantaj?view=tevzi','Tevzi','Saha bakımı'],['/sgk-sorgula','SGK kontrolü','DEMO-SGK-01'],
    ['/kara-liste','Kara liste','DEMO-ADAY-01'],['/dokumanlar','Kurum belgeleri','Personel izin prosedürü'],
    ['/dokumanlar/dijital-arsiv','Dijital arşiv','Saha raporlama talimatı'],['/dokumanlar/cevrimici-arsiv','Çevrimiçi arşiv','Yerel belge'],
    ['/dokumanlar/e-imzali','İmzalı belgeler','Demo Imza'],['/dokumanlar/dijital-imza','Dijital imza','Personel izin prosedürü'],
    ['/dokumanlar/teslim-edilen','Belge teslimi','Personel izin prosedürü'],['/isyerleri','İşyeri yönetimi','Emre Yılmaz'],
    ['/isg','Ramak kala bildirimleri','geçiş işaretlemesi'],['/kalite','İSG düzeltici faaliyetleri','Geçiş işaretlemesini'],
    ['/filehub','FileHub Belge Merkezi','Hat ölçüm ve kalibrasyon kaydı'],
  ]) await check('Portal · '+label,()=>visit(path,content));
  for(const [endpoint,path,field] of [['/hr/employees','/personel','fullName'],['/hr/leaves','/izinler','employeeName'],['/documents','/dokumanlar','title'],['/documents/archive','/dokumanlar/dijital-arsiv','title']]){
    await check('Portal · Kayıt ayrıntısı '+path,async()=>{const row=(await api(endpoint)).items[0];assert.ok(row);await visit(path+'/'+row.id,row[field]||'Talep');});
  }
  for(const [path,detail] of [['/isg','geçiş işaretlemesi'],['/kalite','Geçiş işaretlemesini']]) await check('Portal · İşyeri kaydının ayrıntısı '+path,async()=>{
    await visit(path,detail); await main.locator('a[href^="'+path+'/"]').first().click();await expect(main).toContainText(detail);
  });
  await check('FileHub · Sol menü, aynı adres ve tarayıcı geçmişi',async()=>{
    const nav=page.getByRole('navigation',{name:'Ana menü'});
    await visit('/dokumanlar','Personel izin prosedürü');
    const group=nav.getByRole('button',{name:'Dokümanlar',exact:true});
    const links=group.locator('..').locator('.rail-children a');
    const labels=await links.allTextContents();
    const entry=nav.getByRole('link',{name:'FileHub · Doküman ve kalite merkezi'});
    await entry.click();
    await expect(main).toContainText('Hat ölçüm ve kalibrasyon kaydı');
    assert.equal(new URL(page.url()).pathname,'/filehub');
    await page.screenshot({path:out+'/05-filehub-belgeler.png'});
    await expect(entry).toHaveAttribute('aria-current','page');
    assert.deepEqual(await links.allTextContents(),labels);
    await expect(page.locator('.filehub-ui aside.sidebar, .filehub-ui .sidebar-brand, .filehub-ui iframe')).toHaveCount(0);
    await fhNav('Kalite Merkezi');
    await expect(main).toContainText('Ölçüm etiketi güncellenmeli');
    assert.equal(page.url(),portal+'/filehub/kalite');
    await page.goBack();await expect(main).toContainText('Hat ölçüm ve kalibrasyon kaydı');
    await page.goForward();await page.reload();await expect(main).toContainText('Ölçüm etiketi güncellenmeli');
    assert.equal(context.pages().length,1);
  });
  await check('FileHub · Dar ekranda bölüm geçişi ve portal menüsü',async()=>{
    try {
      for (const width of [360,390,768]) {
        await page.setViewportSize({width,height:844});
        for (const [section,content] of [['Belge Merkezi','Hat ölçüm ve kalibrasyon kaydı'],['Ortak Alanlar','Kalite'],['Belge Kabul','İncelenecek saha yazısı'],['Kalite Merkezi','Ölçüm etiketi güncellenmeli']]) {
          await fhNav(section); await expect(main).toContainText(content);
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),width+' px · '+section+' yatay taşıyor');
        }
      }
      await page.setViewportSize({width:390,height:844});
      await fhNav('Kalite Merkezi');await expect(main).toContainText('Ölçüm etiketi güncellenmeli');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Sayfa yatay taşıyor');
      await page.screenshot({path:out+'/04-filehub-mobil.png'});
      await page.getByRole('button',{name:'Menüyü aç'}).click();
      await expect(page.getByRole('link',{name:'FileHub · Doküman ve kalite merkezi'})).toBeVisible();
      await page.getByRole('button',{name:'Menüyü kapat'}).click();
    } finally { await page.setViewportSize({width:1440,height:980}); }
  });
  await check('FileHub · Bulunmayan bölümden Belge Merkezi’ne dönüş',async()=>{
    await page.goto(portal+'/filehub/bilinmeyen');await expect(main).toContainText('FileHub bölümü bulunamadı');
    await main.getByRole('link',{name:'Belge Merkezi’ne dön'}).click();await expect(main).toContainText('Hat ölçüm ve kalibrasyon kaydı');
  });
  await check('FileHub · Bağlantı kesintisinden tekrar deneme',async()=>{
    const where='**/api/filehub/connect*';
    await page.route(where,r=>r.fulfill({status:503,json:{message:'FileHub geçici olarak çevrimdışı.'}}));
    try {await page.reload();await expect(main.getByRole('alert')).toContainText('FileHub geçici olarak çevrimdışı.');}
    finally {await page.unroute(where);}
    await main.getByRole('button',{name:'Yeniden dene'}).click();await expect(main).toContainText('Hat ölçüm ve kalibrasyon kaydı');
  });
  await check('FileHub · Yerel PDF ve OCR dosyaları',async()=>{
    for (const path of ['pdf.worker.min.mjs','worker.min.js','lang/tur.traineddata.gz','lang/eng.traineddata.gz']){
      const response=await page.request.head(portal+'/processors/'+path);
      assert.equal(response.status(),200,path);
      assert.ok(Number(response.headers()['content-length'])>1024,path);
      assert.ok(!response.headers()['content-type'].includes('text/html'),path);
    }
  });
  await check('FileHub · Oturum, yazma doğrulaması ve kurum sınırı',async()=>{
    const anonymous=await browser.newContext();
    try {assert.equal((await anonymous.request.get(portal+'/api/filehub/me')).status(),401);} finally {await anonymous.close();}
    assert.equal((await page.request.post(portal+'/api/filehub/settings/sessions/revoke-others',{data:{}})).status(),403);
    assert.equal((await page.request.get(portal+'/api/filehub/me?org=999999')).status(),403);
  });
  for(const [destination,heading] of [['Kontrollü dokümanlar','Belge Merkezi'],['Ortak alanlar','Ortak Alanlar'],['Belge kabulü','Belge Kabul'],['Kalite Merkezi','Kalite Merkezi']])
    await check('Tek oturum · '+heading,async()=>{await land(destination);await expect(page.locator('main')).toContainText(({'Belge Merkezi':'Hat ölçüm ve kalibrasyon kaydı','Belge Kabul':'İncelenecek saha yazısı','Kalite Merkezi':'Ölçüm etiketi güncellenmeli','Ortak Alanlar':'Kalite'})[heading]);assert.ok(!new URL(page.url()).hash.includes('erp-sso'));});
  await check('FileHub · DÖF ve denetim kaynağı',async()=>{await page.screenshot({path:out+'/02-kalite.png'});await page.getByRole('button',{name:/DÖF-.*Ölçüm etiketi/}).first().click();await expect(page.getByText('Kontrol periyodu kayda alınmamış.').first()).toBeVisible();});
  for(const [button,text] of [['Genel Bakış','Ortak Alanlar'],['Ortak Alanlar','Kalite'],['Belge Merkezi','Hat ölçüm ve kalibrasyon kaydı'],['Belge Kabul','İncelenecek saha yazısı'],['Kalite Merkezi','Ölçüm etiketi güncellenmeli'],['Aktivite','Aktivite'],['Arşivler','Kalite'],['Kullanıcılar','member@ornek.invalid'],['Roller ve Yetkiler','Roller'],['Sistem Durumu','Nextcloud'],['Ayarlar','Oturum']]) {
    await check('FileHub · '+button,async()=>{await fhNav(new RegExp('^'+button));if(button==='Kullanıcılar') await page.getByRole('textbox',{name:'Ara',exact:true}).fill('demo.member');await expect(page.locator('main')).toContainText(text);});
  }
  for(const [area,name,detail] of [
    ['Denetim alanı','Hat bakım iç denetimi','Hat ölçüm ekipmanı'],['Şikâyet alanı','Saha raporu gecikti','DEMO-HAT-01'],
    ['Cihaz alanı','Hat ölçüm saati','Örnek kalibrasyon ölçümü'],['Tedarikçi alanı','Örnek Ölçüm Ltd.','Örnek dönem değerlendirmesi']]){
    await check('Kalite · '+name,async()=>{await fhNav(/^Genel Bakış/);await fhNav(/^Kalite Merkezi/);
      const selector=page.getByRole('combobox',{name:new RegExp('^'+area)}).first(); const option=selector.locator('option').filter({hasText:/^Kalite$/}).first();
      await selector.selectOption(await option.getAttribute('value')); await page.getByRole('button',{name:new RegExp(name)}).first().click();
      await expect(page.locator('main')).toContainText(detail);
    });
  }
  await check('FileHub · İnceleme ve onay kuyrukları ve üretilmiş şablon',async()=>{
    const r=await page.request.get(portal+'/api/filehub/dms/documents');assert.ok(r.ok());const docs=(await r.json()).documents;
    for(const [title,status] of [['Teknik inceleme bekleyen yağlama planı','REVIEW'],['Onay bekleyen bakım teslim tutanağı','APPROVAL_PENDING'],['Şablondan üretilen saha teslim yazısı','DRAFT']]) assert.equal(docs.find(d=>d.title===title)?.status,status);
  });
  await check('FileHub · Yayımlanan belgenin dosyası, şablonu ve saklama politikası',async()=>{
    const get=async(path)=>{const res=await page.request.get(portal+path.replace('/api/','/api/filehub/'));assert.ok(res.ok(),path+' '+res.status());return res.json();};
    const catalogue=await get('/api/dms/templates');assert.ok(JSON.stringify(catalogue).includes('Örnek saha yazısı'));
    const policies=await get('/api/admin/dms/retention-policies');assert.ok(JSON.stringify(policies).includes('Yıllık saha kaydı incelemesi'));
    await fhNav(/^Belge Merkezi/); await page.getByText('Hat ölçüm ve kalibrasyon kaydı',{exact:true}).first().click();
    await expect(page.getByRole('dialog')).toContainText('Hat ölçüm ve kalibrasyon kaydı');
    const docs=await get('/api/dms/documents?q=Hat%20%C3%B6l%C3%A7%C3%BCm'); const record=docs.documents.find(d=>d.title==='Hat ölçüm ve kalibrasyon kaydı');
    assert.ok(record);const information=await get('/api/dms/documents/'+record.id);const version=information.versions[0];
    const bytes=await page.request.get(portal+'/api/filehub/dms/documents/'+record.id+'/file?version='+version.id);
    assert.equal(bytes.status(),200);assert.match((await bytes.body()).toString('utf8'),/Yerel örnek kaydı/);
    await page.getByRole('button',{name:'Pencereyi kapat'}).click();
  });
  for(const [tab,needle] of [['Dosyalar','Vardiya-notu.txt'],['Belgeler','Hat ölçüm ve kalibrasyon kaydı'],['Üyeler ve İzinler','Kalite'],['Etkinlik',''],['Paylaşımlar','Vardiya-notu.txt'],['Alan Ayarları','Ortak Alan Ayarları']]){
    await check('Ortak alan · '+tab,async()=>{
      await fhNav(/^Ortak Alanlar/);const card=page.locator('button.space-card').filter({has:page.getByText('Kalite',{exact:true})});
      await card.first().click();await page.getByRole('tab',{name:tab,exact:true}).click();
      if(needle) await expect(page.getByRole('tabpanel')).toContainText(needle);else await expect(page.getByRole('tabpanel')).toContainText(/Sistem|Deniz|Kayıt|üyelik|başarılı/i);
    });
  }
  await check('FileHub · Meditech’e dönüş',async()=>{await page.getByRole('link',{name:'Buray Portal ana sayfa'}).click();await expect(main).toContainText('Çalışan dağılımı');});
  await check('Tek oturum · tek kullanımlık giriş ve kurum doğrulaması',async()=>{
    const issued=await page.request.post(portal+'/api/integrations/filehub/launch',{data:{section:'spaces'}});assert.equal(issued.status(),200);
    const {url}=await issued.json();const token=new URL(url).hash.slice(9);
    const redeem=()=>page.request.post(fh+'/api/auth/erp-sso',{headers:{Origin:fh},data:{token}});
    assert.equal((await redeem()).status(),200);assert.equal((await redeem()).status(),401);
    const {profile}=await api('/integrations/filehub');const password=(await readFile(passwordFile,'utf8')).trim();
    const verify=(tenantId)=>page.request.post(portal+'/api/iam/login',{data:{email:profile.email,password,tenantId}});
    const valid=await verify(profile.tenantId);assert.equal(valid.status(),200);assert.equal((await valid.json()).user.id,profile.sub);
    assert.equal((await verify('aaaa0000-aaaa-4000-8000-aaaa00000000')).status(),401);
  });
  for (const role of ['hr','editor','member']) await check('Rol kapsamı · '+role,async()=>{
    const response=await page.request.post(portal+'/api/auth/demo',{data:{role}}); assert.equal(response.status(),204);
    const me=await api('/auth/session');assert.equal(me.user.role,role);
    await land('Kontrollü dokümanlar');
    const user=await (await page.request.get(portal+'/api/filehub/me')).json();
    assert.equal(user.username,'demo.'+role);assert.equal(user.role,'USER');assert.equal(user.erpManaged,true);
    await filehubNav(page).locator('summary').click();await expect(filehubNav(page).getByRole('button',{name:'Kullanıcılar'})).toHaveCount(0);
  });
  await check('FileHub · Çalışan yönetim bağlantısında yetki uyarısı görür',async()=>{
    await page.goto(portal+'/filehub/kullanicilar');
    await expect(main.getByRole('alert')).toContainText('Bu bölüme erişim yetkiniz yok');
    await expect(main.getByRole('table')).toHaveCount(0);
    await main.getByRole('button',{name:'Belge Merkezi’ne dön'}).click();await expect(filehubNav(page)).toBeVisible();
  });
  await check('Çalışan uygulaması · giriş, bildirim detayı ve yeni form',async()=>{
    await page.setViewportSize({width:390,height:844});await page.goto(portal+'/calisan/');
    await page.getByTestId('email').fill('member@ornek.invalid');await page.getByTestId('password').fill((await readFile(passwordFile,'utf8')).trim());
    await page.getByRole('button',{name:'Giriş yap'}).click();await expect(page.getByText('Bildirimlerim',{exact:true})).toBeVisible();
    await page.screenshot({path:out+'/03-calisan.png'});await page.getByRole('button',{name:/geçiş işaretlemesi/}).first().click();await expect(page.getByRole('button',{name:'Durumu yenile'})).toBeVisible();
    await page.getByRole('button',{name:'Bildirimlerime dön'}).click();await page.getByRole('button',{name:'Ramak kala bildir'}).click();await expect(page.getByTestId('description')).toBeVisible();
  });
  if(errors.length) results.push({name:'Tarayıcı istisnaları',ok:false,message:[...new Set(errors)].join(' / ')});
} finally {
  await browser.close();await writeFile(out+'/ekranlar.json',JSON.stringify({at:new Date().toISOString(),passed:results.filter(x=>x.ok).length,failed:results.filter(x=>!x.ok).length,results},null,2)+'\n');
}
if(results.some(r=>!r.ok)) process.exitCode=1;
