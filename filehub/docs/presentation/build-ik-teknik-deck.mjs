import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Presentation, PresentationFile, FileBlob } from '@oai/artifact-tool';

// Run from the repository root with the bundled artifact runtime. This builder
// does not modify the previous deck or connect to any live application.
const root = process.cwd();
const build = process.env.FILEHUB_PRESENTATION_BUILD || path.join(root, '.local/presentation-ik-teknik');
const skill = process.env.FILEHUB_PRESENTATION_SKILL_DIR;
const python = process.env.FILEHUB_PRESENTATION_PYTHON;
if (!skill || !python) throw new Error('FILEHUB_PRESENTATION_SKILL_DIR and FILEHUB_PRESENTATION_PYTHON are required.');
const canonicalScreens = { 'merkez.png': 'merkez-ik-teknik.png', 'upload.png': 'yukleme-teknik.png', 'intake-document-only.png': 'kabul-yetkili-kayit.png' };
const output = process.env.FILEHUB_PRESENTATION_OUTPUT || path.join(root, 'artifacts/presentations/FileHub-Belge-Yonetimi-IK-ve-Teknik-Ofis-v4.pptx');
const { resolvePresentationFont, finalizePresentation } = await import(pathToFileURL(path.join(skill, 'container_tools/artifact_tool_utils.mjs')).href);
const font = resolvePresentationFont({ fontFamily: 'Arial' });
const C = { navy: '#11273B', ink: '#18364D', muted: '#566B7B', orange: '#F39323', white: '#FFFFFF', pale: '#F1F5F8', line: '#D6E0E6' };
const p = Presentation.create({ slideSize: { width: 1280, height: 720 } });
let number = 0;
const tableOwners = [];
const source = 'Ürün kaynakları: docs/document-management.md, docs/authorization.md, server/access/policy.ts, server/routes/intake.ts ve app/dms/intake-view.tsx. Örnek kişi, belge ve kodlar kullanım senaryosudur. Kurumun kesin politikası veya zorunlu kod biçimi değildir.';

function text(s, value, x, y, w, h, size = 28, color = C.ink, bold = false) {
  const o = s.shapes.add({ geometry: 'textbox', position: { left: x, top: y, width: w, height: h }, fill: 'none', line: { fill: 'none', width: 0 } });
  o.text = value;
  o.text.style = { typeface: font, fontSize: size, color, bold, autoFit: 'none' };
  return o;
}
function slide(title, notes, dark = false) {
  const s = p.slides.add();
  number += 1;
  s.background.fill = dark ? C.navy : C.white;
  text(s, title, 72, 48, 1136, number === 1 ? 186 : 108, number === 1 ? 56 : 44, dark ? C.white : C.navy, true);
  text(s, String(number).padStart(2, '0'), 1150, 668, 58, 25, 16, dark ? C.white : C.muted);
  s.speakerNotes.textFrame.setText(notes + '\n\n' + source);
  return s;
}
function prose(s, paragraphs, start = 184, size = 30, gap = 130) {
  paragraphs.forEach((v, i) => text(s, v, 72, start + i * gap, 1115, gap - 22, size, i === 0 ? C.ink : C.muted));
}
function node(s, label, x, y, w = 250, h = 116) {
  const o = s.shapes.add({ geometry: 'rect', position: { left: x, top: y, width: w, height: h }, fill: C.pale, line: { fill: C.line, width: 1 } });
  o.text = label;
  o.text.style = { typeface: font, fontSize: 27, color: C.navy, bold: true, alignment: 'center', verticalAlignment: 'middle', autoFit: 'none' };
  return o;
}
function connect(s, a, b, from = 'right', to = 'left') {
  return s.shapes.connect(a, b, { kind: from === 'right' ? 'straight' : 'elbow', fromSide: from, toSide: to, line: { fill: C.orange, width: 3 }, tail: { type: 'arrow', width: 'med', length: 'med' } });
}
function flow(s, labels, y = 235) {
  const width = (1136 - (labels.length - 1) * 32) / labels.length;
  const boxes = labels.map((v, i) => node(s, v, 72 + i * (width + 32), y, width, 120));
  boxes.slice(1).forEach((b, i) => connect(s, boxes[i], b));
  return boxes;
}
function table(s, values, widths = [245, 440, 451], top = 180, height = 414, size = 25) {
  tableOwners.push(number);
  const t = s.tables.add({ rows: values.length, columns: values[0].length, left: 72, top, width: 1136, height, values, columnWidths: widths });
  t.borders.assign({ fill: C.line, width: 1 });
  t.styleOptions = { headerRow: true };
  for (let r = 0; r < values.length; r += 1) {
    t.rows[r].height = height / values.length;
    for (let c = 0; c < values[0].length; c += 1) {
      const cell = t.getCell(r, c);
      cell.fill = r === 0 ? C.navy : (r % 2 ? C.white : C.pale);
      cell.text.style = { typeface: font, fontSize: size, color: r === 0 ? C.white : C.ink, bold: r === 0 };
    }
  }
  return t;
}
async function screen(s, name, fallback, x = 72, y = 244, w = 1136, h = 363) {
  const target = process.env.FILEHUB_PRESENTATION_SCREENS ? path.join(process.env.FILEHUB_PRESENTATION_SCREENS, name) : path.join(root, 'docs/user-guide/assets', canonicalScreens[name]);
  try {
    const data = await fs.readFile(target);
    const crops = {
      'intake-document-only.png': { left: 0.215, top: 0.365, right: 0.025, bottom: 0.24 },
      'merkez.png': { left: 0.215, top: 0.522, right: 0.025, bottom: 0.103 },
      'upload.png': { left: 0.03, top: 0.125, right: 0.03, bottom: 0.704 },
    };
    const crop = crops[name];
    // The crop remains editable in PowerPoint. Match the frame to the cropped
    // PNG aspect ratio explicitly so table and form text never stretches.
    const pixelWidth = data.readUInt32BE(16) * (1 - (crop?.left || 0) - (crop?.right || 0));
    const pixelHeight = data.readUInt32BE(20) * (1 - (crop?.top || 0) - (crop?.bottom || 0));
    const scale = Math.min(w / pixelWidth, h / pixelHeight);
    const frameWidth = pixelWidth * scale;
    const frameHeight = pixelHeight * scale;
    s.images.add({ blob: new Uint8Array(data), contentType: 'image/png', alt: 'Yerel FileHub ekranı, örnek kayıtlarla kullanım gösterimi', fit: 'contain', ...(crop ? { crop } : {}), position: { left: x + (w - frameWidth) / 2, top: y + (h - frameHeight) / 2, width: frameWidth, height: frameHeight } });
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    text(s, fallback, x, y + 38, w, h - 44, 32, C.ink);
  }
}

// 1
{
  const s = slide('FileHub\nBelge Yönetimi', 'Açılış. Belge Merkezi ve Belge Kabulü, İK ve demiryolu Teknik Ofisin günlük işleri üzerinden anlatacağız. İK tarafında bir eğitim katılım belgesi, Teknik Ofiste bir ray hattı kontrol raporu kullanacağız. Bu örneklerde belge nereden geliyor, nereye gidiyor, kim görüyor ve değişiklik olunca ne oluyor sorularını birlikte takip edeceğiz. Mevcut FileHub dosya ve ortak alan kullanımını sürdürüyor. Yeni belge katmanı bu temele kontrollü kayıt ve iş akışı ekliyor. Yerel uygulamayı anlatıyoruz. Canlı sunucuya geçiş ayrı yayın kabulüne bağlıdır.');
  text(s, 'Belge Merkezi ve Belge Kabul', 72, 303, 1060, 65, 32, C.navy);
  const logo = await fs.readFile(path.join(root, 'public/buray-logo.svg'));
  s.images.add({ blob: new Uint8Array(logo), contentType: 'image/svg+xml', fit: 'contain', position: { left: 72, top: 542, width: 260, height: 43 }, alt: 'Buray kurumsal logosu' });
}
// 2
{
  const s = slide('Günlük işte belge soruları', 'Bir eğitim katılım belgesi e-posta eki olarak gelir. İK uzmanı dosyayı saklar, fakat daha sonra hangi çalışan ve hangi eğitim için geldiğini tekrar araştırması gerekir. Teknik Ofiste raporun ilk kopyası ve düzeltme sonrası kopyası farklı klasörlerde olabilir. Kontrol eden kişi yanlış sürüme bakarsa sürecin takibi zorlaşır. Bunlar kurumun ölçülmüş mevcut problemleri değil, belge yönetiminin çözmeye çalıştığı basit senaryolardır. Yeni yapıda dosyayı belge kimliği, türü, ilgili bilgileri ve karar geçmişiyle birlikte bulabiliriz. Kimin işlem yapacağı ve hangi sürümün onay aldığı da aynı kayıt içinde görünür.');
  prose(s, ['İK uzmanı, eğitim belgesinin hangi çalışana ait olduğunu kolayca bulmak ister.', 'Teknik Ofis, ray hattı kontrol raporunun hangi sürümünün onay aldığını bilmek ister.', 'Her iki ekip de belgenin kimde beklediğini ve son değişikliği görmek ister.'], 182, 31, 143);
}
// 3
{
  const s = slide('FileHub üzerine eklenen belge yapısı', 'Mevcut FileHub kullanıcıları, alan üyeliklerini, dosya işlemlerini ve depolamayı sağlıyor. Yeni geliştirme bunları ortadan kaldırmıyor. Örneğin bir ortak alana normal dosya yüklemek hâlâ dosya işlemidir. Belge Merkezi üzerinden yüklediğimiz kontrol raporu ise yönetilen belge kaydı olur. Türünü, numarasını, sürümlerini ve iş akışı kararlarını o kayıtta takip ederiz. Ayrım önemlidir. Ortak alandaki her eski dosya kendiliğinden belge kaydına dönüşmez. Şirket mevcut dosya kullanımını sürdürürken kurallı yönetmek istediği içeriği belge sürecine alabilir.');
  table(s, [['Konu', 'FileHub temeli', 'Yeni belge yapısı'], ['İçerik', 'Dosya ve ortak alan', 'Tür, kod ve belge bilgileri'], ['İşlem', 'Yükleme ve dosya yönetimi', 'Görev, inceleme ve onay'], ['Değişiklik', 'Temel işlem kayıtları', 'Sürüm ve karar geçmişi'], ['Erişim', 'Alan üyeliği ve izinler', 'Belgeye özel kapsam ve gizlilik']]);
}
// 4
{
  const s = slide('Belge Kabul, Merkez ve FileHub', 'Belge Kabul, gelen belgenin ilk kontrolünü ve doğru çalışma alanına yönlendirmesini yönetir. Belge Merkezi, belgenin bulunmasını ve yaşam döngüsünü yönetir. FileHub kullanıcı, alan, dosya ve kota temelini sağlar. Aynı belge kaydı bu bölümler arasında devam eder. Kabulden Teknik Ofise yönlenen raporun kimliği korunur. Kullanıcının geçmişi yeniden kurması gerekmez. Dosyanın bulunduğu alan değişebilir ve hedef alandaki erişim kuralları yeniden geçerli olur. Bu şemayı üç ayrı belge deposu gibi okumamalıyız. Bölümler farklı işleri yürütür, kayıt ve geçmiş ortak kalır.');
  const a = node(s, 'Belge Kabul\nGelen belgeyi değerlendirir', 72, 185, 370, 120);
  const b = node(s, 'Belge Merkezi\nBelge sürecini takip eder', 838, 185, 370, 120);
  const c = node(s, 'Ortak belge kaydı\nDosya, sürümler ve işlem geçmişi', 388, 385, 504, 120);
  const d = node(s, 'FileHub\nKullanıcı ve depolama altyapısı', 388, 560, 504, 80);
  connect(s, a, c, 'bottom', 'left'); connect(s, b, c, 'bottom', 'right'); connect(s, c, d, 'bottom', 'top');
}
// 5
{
  const s = slide('Belgenin kendisi nereden gelir?', 'Kullanıcı belgenin kendisini seçtiği PDF, DOCX veya desteklenen başka bir dosyayla getirir. Örneğin eğitim kuruluşundan gelen PDF dosyasını İK uzmanı indirir ve yükler. Teknik Ofis, hazırladığı kontrol raporunu PDF veya DOCX olarak yükleyebilir. Belge türü seçmek dosya üretmez. Formdaki başlık ve alanlar dosyayı tarif eder. Belge oluşturma, bu dosyanın yönetilen kaydını oluşturmaktır. Uygulama tam bir Word düzenleyicisi değildir. Belge hangi bölüme ait olduğu belli ise doğrudan Belge Merkezine, ilk kontrol veya yönlendirme gerekiyorsa Belge Kabule girer. Gmail eklerini otomatik almak ayrı ve varsayılan kapalı entegrasyondur.');
  text(s, 'Kullanıcı mevcut PDF, DOCX veya desteklenen dosyasını yükler.', 72, 181, 1110, 105, 34, C.navy, true);
  node(s, 'Belgenin yeri belliyse\nMerkezden doğrudan yükleme', 72, 335, 504, 126);
  node(s, 'İlk kontrol gerekiyorsa\nBelge Kabule yükleme', 704, 335, 504, 126);
  text(s, 'Tür ve belge bilgileri dosyayı tanımlar. Tür seçimi tek başına dosya üretmez.', 72, 549, 1100, 90, 29, C.muted);
}
// 6
{
  const s = slide('Belge Merkezinde günlük çalışma', 'Belge Merkezi kullanıcının mevcut yetkilerine göre görebildiği kayıtları listeler. Genel toplamlar da bu yetki sınırına uyar. Kullanıcı tüm belgeleri inceleyebilir, onay kuyruğunu açabilir veya kendisine atanan kayıtları takip edebilir. Belge başlığını açınca dosya, belge bilgileri ve sürümler aynı detay ekranında görünür. Arama ve filtreler çok sayıda belgeyi daraltmaya yardımcı olur. Buradaki herkes aynı ekranı açsa bile herkes aynı belgeleri görmez. Gizlilik, rol kapsamı ve belgeye özel izinler sonucu belirler. Bir belgeyi görmek, onu düzenleyebilmek veya indirebilmek anlamına da gelmez.');
  text(s, 'Kullanıcı, yetkili olduğu belgeleri ve kendi iş kuyruğunu aynı merkezden takip eder.', 72, 170, 1136, 87, 29, C.navy, true);
  await screen(s, 'merkez.png', 'Tüm belgeler, Onay kuyruğu ve Bana atananlar bölümleri farklı çalışma ihtiyaçlarını karşılar.\n\nBelge başlığını açınca kayıt detayına geçilir.');
}
// 7
{
  const s = slide('Belgeyi bulmak için basit aramalar', 'İK uzmanı önce eğitim adını arar, sonra belge türünü ve uygun tarih filtresini seçerek sonuçları daraltır. Teknik Ofis çalışanı bir rapor numarasını veya kayıtlı raporda geçen konum bilgisini arayabilir. İçerik araması yalnız güncel, temiz ve işlenmiş sürümün çıkarılmış metnini kullanır. Görsel veya taranmış PDF için metin işleme tamamlanmalı, metin okunabilir olmalıdır. Dinamik alanlar ayrı filtrelerle aranır, her alan kendiliğinden tam metin aramasına girmez. Arama gizli belgenin varlığını açığa çıkarmaz. Sonuç bulunamaması belgenin kesinlikle bulunmadığı anlamına gelmeyebilir. Kullanıcı yetkisini, filtreleri ve işleme durumunu kontrol etmelidir.');
  prose(s, ['İK: “Oryantasyon” sözcüğüyle eğitim kayıtlarını bulur ve tür filtresiyle daraltır.', 'Teknik Ofis: Rapor numarasını veya işlenmiş metindeki “Km 12+400” ifadesini arar.', 'Dosya metni henüz işlenmemişse içerik araması tamamlanmış sonucu göstermez.'], 183, 31, 145);
}
// 8
{
  const s = slide('Yeni belgeyi yükleme adımları', 'Yeni yüklemede kullanıcı belge oluşturabileceği alanı seçer. Ardından dosyayı ekler, belge türünü seçer ve gerekli alanları tamamlar. Dosyanın adı ile belgenin ekranda görünen başlığı farklı olabilir. Kullanıcı anlaşılır bir başlık kullanmalıdır. Yükleme formundan genel Proje alanı kaldırıldı. Teknik bilgi gerekiyorsa kurum o bilgiye uygun dinamik alan tanımlar. Sunucu dosya biçimini ve güvenlik koşullarını doğrular. Production profili temiz antivirüs kanıtı olmadan yüklemeyi kabul etmez. Başarılı kayıttan sonra metin işleme ayrı sunucu süreciyle devam edebilir. Kullanıcı yükleme ile onay veya yayın işlemlerini karıştırmamalıdır.');
  flow(s, ['Yetkili alan\nve dosya', 'Belge türü\nseçimi', 'Gerekli bilgileri\ntamamlama', 'Yükleme ve\nmetin işleme']);
  text(s, 'Örnek: “Ray hattı kontrol raporu, Km 12+400” başlığı dosyanın ne olduğunu açıklar.', 72, 440, 1110, 115, 31, C.muted);
  text(s, 'Yükleme formunda genel Proje alanı yoktur.', 72, 590, 1110, 45, 25, C.ink);
}
// 9
{
  const s = slide('Çok sayıda belge türüyle çalışma', 'Belge türleri yönetilebilir bir katalogdan gelir. Yönetici, kurumun kullandığı türleri ve bu türlerin alanlarını tanımlar. Kullanıcı yüzlerce seçenek arasında uzun bir listeyi kaydırmak yerine yükleme formundaki tür aramasına yazar. Türkçe karakter kullanmadan yapılan arama da uygun sonuçları bulmaya yardımcı olur. Kullanıcı yalnız mevcut katalogdan bir tür seçebilir, serbest metin yazarak yeni tür açamaz. Ekran aynı anda sınırlı sayıda sonuç gösterir. Daha dar arama yapmak doğru seçeneği bulmayı kolaylaştırır. Pasif tür yeni yüklemelerde görünmez, eski belgelerdeki tür ve alan geçmişi korunur.');
  text(s, 'Kullanıcı tür adını yazar ve yönetilen katalogdaki uygun seçeneği seçer.', 72, 170, 1136, 80, 30, C.navy, true);
  await screen(s, 'upload.png', 'Örnek: “eğitim” veya “kontrol” yazarak ilgili türlere ulaşılır.\n\nYeni türleri yönetici tanımlar. Pasif türler yeni belge seçiminde görünmez.');
}
// 10
{
  const s = slide('Belge türüne uygun dinamik alanlar', 'İK ile Teknik Ofisin her belge için aynı bilgiyi girmesi gerekmez. Kurum tür bazında gerekli alanları tanımlar. Eğitim kaydında eğitim adı ve katılım tarihi, kontrol raporunda hat kesimi ve kontrol tarihi kullanılabilir. Bunlar katalogda yapılandırılacak örneklerdir, her kurumda hazır zorunlu alanlar değildir. Yönetici metin, sayı, tarih veya seçim gibi alan tiplerini ve zorunlulukları belirler. Kullanıcı seçtiği türün alanlarını görür. Yanlış veya eksik veri sunucuda da doğrulanır. Katalog güncellendiğinde eski belgenin alan şeması kendiliğinden değişmez. Böylece geçmişteki bir kaydı yeni zorunluluklara göre sessizce yeniden yorumlamayız.');
  table(s, [['Örnek belge', 'Tanımlanabilecek alan', 'Kullanıcı ne girer?'], ['Eğitim katılım belgesi', 'Eğitim adı', 'Demiryolu saha oryantasyonu'], ['Eğitim katılım belgesi', 'Katılım tarihi', '6 Ekim 2026'], ['Hat kontrol raporu', 'Hat kesimi', 'Km 12+400'], ['Hat kontrol raporu', 'Kontrol sonucu', 'Uygun veya takip gerekiyor']], [310, 370, 456]);
  text(s, 'Alanlar örnektir. Kurum tür kataloğunda kendi bilgi ihtiyacını tanımlar.', 72, 614, 1110, 40, 24, C.muted);
}
// 11
{
  const s = slide('Belge Kabulde ilk değerlendirme', 'Belge Kabul, gelen dosyanın doğru sürece alınmasını sağlar. Örneğin bir saha çalışanından gelen kontrol raporu önce kabul alanına yüklenir. Metin işleme tamamlanınca sistem kural tabanlı bir sınıflandırma önerisi üretebilir. Yetkili kullanıcı öneriyi değerlendirir, belge türünü doğrular ve yazma yetkisi olan hedef alanı seçer. Kabul alanına erişen sıradan bir okuyucu bütün bu işlemleri yapamaz. Yeni erişim düzeniyle yalnız belirli bir belgeyi görme hakkı olan kullanıcı, özel kabul alanının tamamına erişmeden o kayıtla ilgili görünümü açabilir. Belgenin asıl sınıflandırma ve taşıma yetkileri ayrı kalır.');
  flow(s, ['Gelen dosya\nkayda girer', 'Metin ve tür\nönerisi oluşur', 'Yetkili kişi\nkontrol eder', 'Uygun çalışma\nalanına gider']);
  text(s, 'İK ve Teknik Ofis kabul alanları özel tutulur. Kayıtlar mevcut belge izinlerine göre görünür.', 72, 451, 1110, 135, 31, C.muted);
}
// 12
{
  const s = slide('Tür doğrulama ve yönlendirme', 'Örnek olarak eğitim katılım belgesini ele alalım. Sistem tür önerse bile yetkili İK kullanıcısı dosyanın gerçekten eğitim belgesi olduğunu kontrol eder. Kişisel veya hassas içerikte otomatik yönlendirme sınırlamaları vardır. Personel belgeleri otomatik geçişe girmez. Teknik raporda ise yeterli metin, uygun otomatik kural, uygun gizlilik ve hedefe yazma yetkisi varsa otomatik yönlendirme mümkün olabilir. Uygun koşullar yoksa kayıt kullanıcı kontrolünde kalır. Yanlış hedefe göndermemek için bu koşulları birlikte değerlendiririz. Yönlendirme dosyayı hedef alana taşır ve belge geçmişini korur. Hedefin erişim kuralları o anda tekrar geçerli olur.');
  prose(s, ['İK örneği: Kullanıcı eğitim belgesini kontrol eder ve yetkili İK alanına yönlendirir.', 'Teknik Ofis örneği: Kullanıcı rapor türünü doğrular ve ilgili Teknik Ofis alanını seçer.', 'Hedef alana yazma yetkisi olmadan yönlendirme yapılmaz. Uygun olmayan otomatik sonuç kontrol kuyruğunda kalır.'], 180, 30, 145);
}
// 13
{
  const s = slide('Özel kabul alanında yalnız yetkili kayıt', 'Erişim düzeltmesinin günlük karşılığı ekrandaki İK örneğidir. Elif kabul alanının üyesi değildir. Belgeye özel erişimi sayesinde oryantasyon kontrol listesini görebilir. Belge Kabul bu kullanıcıya yalnız yetkili olduğu kaydı gösterir. Aynı alandaki başka kayıtlar yetkisizse görünmez. Kullanıcı kabul alanına yeni dosya yükleyemez, kuralları göremez ve alan yönetimi yapamaz. Belgeyi atamak tek başına her kullanıcıya erişim oluşturmaz. Uygun belge izni de gerekir. Eğer yetki süresi dolar veya açık ret uygulanırsa kayıt görünümden çıkar. Belge Merkezi ve Belge Kabul aynı belge erişim kararını kullanır. Ekran yerel örnek kaydı gösterir.');
  text(s, 'Belgeye erişim, kabul alanındaki bütün dosyalara erişim hakkı vermez.', 72, 168, 1136, 78, 31, C.navy, true);
  await screen(s, 'intake-document-only.png', 'Kullanıcı yalnız yetkili olduğu kabul kayıtlarını görür.\n\nBu görünümde yeni yükleme, yönlendirme ve alan kuralı yönetimi kapalıdır.');
}
// 14
{
  const s = slide('Alan erişimi ve belge erişimi', 'Bu tabloda üç farklı kullanıcıyı karşılaştırıyoruz. İK alanının üyesi olan kullanıcı yine belge gizliliğine ve kendi işlem izinlerine tabidir. Alanın üyesi olmayan fakat belirli bir belge için uygun rol veya açık belge erişimi bulunan kullanıcı yalnız o kayıt kapsamında çalışır. Belge Kabuldeki belge odaklı görünüm ona alanın yönetimini açmaz. Hiç belge izni olmayan kullanıcıya kayıt gösterilmez. Ayrıca görüntüleme, indirme, düzenleme ve onay farklı izinlerdir. Uygulama her işlem için güncel yetkiyi kontrol eder. Böylece kullanıcı bir görev kaydını görmek için bütün ortak alanı herkese açmak zorunda kalmaz.');
  table(s, [['Kullanıcı durumu', 'Belge Kabulde görünüm', 'Alan üzerinde sonuç'], ['Alan üyesi ve belge yetkili', 'Yetkili kayıtları görür', 'Üyelik izinleri geçerlidir'], ['Yalnız belge yetkili', 'Yalnız yetkili kayıtları görür', 'Yükleme ve yönetim açılmaz'], ['Belge yetkisi yok', 'Kayıt görünmez', 'Ek erişim oluşmaz'], ['Açık ret veya süre dolumu', 'Güncel ret uygulanır', 'Eski bağlantı yetki vermez']], [330, 398, 408], 180, 414, 24);
}
// 15
{
  const s = slide('Şirkete açık alan ve onay ayrımı', 'Şirkete açık bir alan seçtiğimizde alanın görüntüleme ve indirme temeli bütün aktif oturum sahiplerine açılır. Belge gizlilik seviyesi yine erişimi sınırlar. Fakat mevcut davranış yalnız onaylı belgeleri gösteren bir yayın filtresi değildir. Genel veya Birim içi seviyesindeki taslaklar da uygun mevcut izin kapsamında görünebilir. Birim içi etiketi tek başına departman filtresi oluşturmaz. Bu nedenle İK çalışma belgelerini ve kabul alanlarını özel alanlarda yönetiriz. Onay, bir sürümün kurumsal kararını kaydeder. Belgeyi otomatik olarak herkese açmaz. Genel duyuru ihtiyacında hedef alan ve erişim politikası ayrıca açıkça seçilmelidir. Bu sınır yeni ürünü anlatırken özellikle görünür olmalıdır.');
  prose(s, ['İK çalışma belgeleri ve gelen hassas kayıtlar özel alanlarda tutulur.', 'Şirkete açık alanda, uygun gizlilik seviyesindeki taslaklar da mevcut yetki kapsamında görülebilir.', 'Bir belgeyi onaylamak, onu kendiliğinden bütün çalışanlara açmaz.'], 179, 31, 147);
}
// 16
{
  const s = slide('Ana kod ve alt kod düzeni', 'Kurum belge numarasının bölümlerini merkezi şemayla tanımlar. Teknik Ofis için TEK-KONT-2026-000012 gibi bir örnek düşünelim. TEK departman ayrımını, KONT belge kategorisini, 2026 kayıt yılını ve son bölüm sıra numarasını anlatabilir. Bu örneğin kod segmentleri kurumun tasarımına bağlıdır. İK için IK-EGT gibi farklı bir düzen kurulabilir. Sistem sabit ifade, tür, departman, UTC yıl ve sıra segmentlerini destekler. Sıra kontrollü üretilir. Şema değişince eski belge numaraları yeniden yazılmaz. Ana ve alt kodlar bu düzenle modellenir, ayrı zorunlu ana kod ve alt kod nesneleri yoktur.');
  text(s, 'TEK-KONT-2026-000012', 72, 175, 1136, 90, 58, C.navy, true);
  table(s, [['Kod bölümü', 'Örnekteki anlam', 'Kullanıcı için açıklama'], ['TEK', 'Teknik Ofis ayrımı', 'Hangi birimle ilgili?'], ['KONT', 'Kontrol raporu kategorisi', 'Ne tür bir belge?'], ['2026', 'Kayıt yılı', 'Hangi yılda kayda girdi?'], ['000012', 'Kontrollü sıra', 'Hangi belge kaydı?']], [240, 425, 471], 298, 302, 24);
  text(s, 'Örnek kod tasarımıdır. Kurum biçimi kendi ihtiyacına göre tanımlar.', 72, 618, 1110, 40, 24, C.muted);
}
// 17
{
  const s = slide('Ana belge ve ilgili belgeler', 'Teknik Ofis bir hat kontrol raporuna ölçüm tutanağını ve saha fotoğraf kaydını bağlayabilir. Ana rapor içerir ilişkisiyle eklerini gösterir. Başka bir çizime atıfta bulunur ilişkisi kurulabilir. Güncellenmiş rapor eski belgenin yerine geçer bağıyla ilişkilendirilebilir. Bu bağlantılar belge numarasındaki ortak önekten otomatik oluşmaz. Kullanıcı gerekli iki belge yetkisine sahip olmalıdır. Gizli hedef belge başka kullanıcının ilişki listesinde görünmez. Bağlantıyı kaldırmak bağlı dosyayı veya belgeyi silmez. İK tarafında eğitim belgesinin ilgili eğitim duyurusu ile ilişkilendirilmesi de aynı mantığı kullanır.');
  const a = node(s, 'Ana belge\nHat kontrol raporu', 388, 180, 504, 110);
  const b = node(s, 'Alt belge\nÖlçüm tutanağı', 72, 408, 340, 112);
  const c = node(s, 'Alt belge\nSaha fotoğraf kaydı', 458, 408, 340, 112);
  const d = node(s, 'Atıf yapılan belge\nİlgili teknik çizim', 868, 408, 340, 112);
  connect(s, a, b, 'bottom', 'top'); connect(s, a, c, 'bottom', 'top'); connect(s, a, d, 'bottom', 'top');
  text(s, 'Kod benzerliği sınıflandırmayı, ilişki kaydı belgeler arasındaki bağı anlatır.', 72, 578, 1110, 75, 28, C.muted);
}
// 18
{
  const s = slide('Belgeyi hazırlayan ve kontrol eden kişiler', 'Bir departman alanında iş akışı belge türüne göre tanımlı adımlardan geçer. Hazırlayan kişi dosyayı ve alanları tamamlar. İnceleyen, kontrol eden ve nihai onaylayan kendi rolü ve kapsamı içindeki işlemi yürütür. Bu kişiler her kurumda aynı sayıda olmak zorunda değildir. Birimsiz alanlarda daha sade tek adımlı onay akışı da vardır. Sistem ekranda yalnız geçerli adımda yapılabilecek işlemleri gösterir ve sunucuda tekrar doğrular. Rol adı tek başına bütün belgeleri açmaz. Kapsam ve gizlilik gerekir. Hazırlayanın kendi belgesini onaylaması gibi görev ayrılığı sınırları iş akışının parçasıdır.');
  flow(s, ['Hazırlayan\nBilgiyi tamamlar', 'İnceleyen\nİçeriği değerlendirir', 'Kontrol eden\nKontrolünü yapar', 'Onaylayan\nKarar verir']);
  text(s, 'Adımlar belge türünün ve birimin tanımlı akışına göre değişir.', 72, 449, 1100, 100, 32, C.muted);
  text(s, 'Örnek: Teknik Ofis raporu hazırlayanından farklı kişi tarafından değerlendirilir.', 72, 582, 1100, 64, 25, C.ink);
}
// 19
{
  const s = slide('İade, ret ve düzeltme', 'Kontrol eden kişi raporda eksik ölçüm bilgisi görürse iade kararı verir ve gerekçeyi yazar. Hazırlayan bu gerekçeyi okuyup bilgiyi düzeltir. Yeni çalışma gerekli iş akışından tekrar geçer. Ret ise olumsuz kararın ayrı kaydıdır. İade ile ret aynı anlamı taşımaz. Görüş ve yorumlar da onay kararı yerine geçmez. Kullanıcı doğru işlem düğmesini seçmelidir. İşlem sırasında başka bir kişi belgeyi değiştirmişse sistem çakışmayı bildirir. Kullanıcı sayfayı yenileyip yeni durumu değerlendirir. Bu yaklaşım aynı anda çalışan kişilerin birbirinin son kararını sessizce ezmesini engeller.');
  prose(s, ['Teknik Ofis kontrolü: “Ölçüm tarihi eksik” gerekçesiyle rapor iade edilir.', 'Hazırlayan eksik bilgiyi tamamlar ve gerekli inceleme adımına tekrar gönderir.', 'Görüş yazmak, belgeyi onaylamak anlamına gelmez. Ret kararı da iadeden ayrı izlenir.'], 179, 31, 147);
}
// 20
{
  const s = slide('Çalışma sürümü ve onaylı sürüm', 'Bir raporun ilk sürümü onay aldıktan sonra yeni ölçüm geldiğini düşünelim. Yetkili kişi önce Revizyon oluştur işlemiyle yeni çalışmayı açar. Ardından yeni dosyayı yükler veya gerekli belge bilgisini düzenler. Onaylı belgeye doğrudan yeni dosya yüklenmez. Önceki onaylı sürüm kayıtta korunur. Yeni çalışma yeniden onaylanmadan önceki onayın yerine geçmez. Kullanıcı detay ekranında hangi sürümün güncel çalışma, hangisinin onaylı olduğunu ayırt edebilir. Önceki bir sürümden taslak oluşturmak da geçmişi silmez. Bilgi değişikliğinde fiziksel dosyayı tekrar çoğaltmak gerekmeyebilir. Ayrı bir yayın düğmesi veya PUBLISHED durumu yoktur. Nihai onay ilgili sürümü ve yayın tarihini kaydeder.');
  flow(s, ['Sürüm 1\nOnaylı kayıt', 'Revizyon oluştur\nYeni çalışma', 'Yeni dosya ve\nyeniden onay', 'Yeni onaylı\nsürüm']);
  text(s, 'Yeni çalışma açılırken önceki onaylı sürüm korunur.', 72, 446, 1100, 90, 36, C.navy, true);
  text(s, 'Örnek: Yeni ölçüm bilgisi, eski onaylı raporu sessizce değiştirmez.', 72, 573, 1100, 70, 28, C.muted);
}
// 21
{
  const s = slide('İK örneğinde sürüm takibi', 'İK uzmanı eğitim katılım belgesini sisteme alır. Belgenin alanları kontrol edilir ve sürüm 1 onay alır. Sonra eğitim başlığının yanlış yazıldığını fark edelim. Yetkili kişi önce Revizyon oluştur işlemini kullanır, sonra yeni çalışmada başlığı düzeltir. Önceki sürüm 1 ve onun onay bağlamı kaybolmaz. Yeni çalışmanın tekrar gerekli akışa girmesi gerekir. İşlemler yeni sürüm kayıtları bırakır. Kullanıcı geçmiş sürümün dosyasını açarken görüntüleme ve indirme yetkileri ayrıca geçerlidir. Bir dosya üzerinde yerel bilgisayarda yapılan değişiklik uygulamaya yeni sürüm yüklenmeden kayıtlı belgeyi değiştirmez. Ekip aynı belgeye ait güncellemeyi bağımsız belgeler olarak tekrar tekrar yüklemek yerine revizyon ve sürüm işlemleriyle takip etmelidir.');
  table(s, [['Aşama', 'İK kullanıcısının yaptığı işlem', 'Kayıtta görülen sonuç'], ['İlk kayıt', 'Eğitim belgesini yükler', 'Sürüm 1 oluşur'], ['İlk karar', 'Yetkili kişi onay verir', 'Sürüm 1 onaylı kalır'], ['Düzeltme', 'Revizyon açar, başlığı düzeltir', 'Yeni çalışma sürümleri oluşur'], ['Yeni karar', 'Akış yeniden tamamlanır', 'Yeni sürüm onaylı referans olur']], [210, 471, 455], 180, 414, 24);
}
// 22
{
  const s = slide('İşlem geçmişi ve loglama', 'Belge etkinliği, kimlerin hangi işlemi yaptığını ve işlemin hangi sürümle ilgili olduğunu kurumun log politikası kapsamında gösterir. Kontrol raporunun ilk yüklemesini, bilgi değişikliğini, iade gerekçesini ve nihai kararını aynı bağlamda okuyabiliriz. Hassas dinamik alan değerleri audit kaydında açıkça gösterilmez. Karar kayıtları sürüme bağlanır. Uygulamada kurumun önceden onayladığı özel hesap log muafiyetleri korunur. Bu nedenle her hesabın her işlemi istisnasız aynı audit ekranına yansır demiyoruz. Muafiyet belge kararını veya teknik dosya işlem kanıtını ortadan kaldırmaz. Kayıtlar şirketin yetki ve log politikasıyla birlikte değerlendirilmelidir.');
  prose(s, ['Teknik Ofis raporunun ne zaman geldiği ve hangi sürümün onay aldığı takip edilir.', '“Ölçüm tarihi eksik” iade gerekçesi, ilgili kararın geçmişinde kalır.', 'Hassas alan değerleri gizlenir. Sistem kurumun tanımlı log politikasını uygular.'], 180, 31, 144);
}
// 23
{
  const s = slide('Görevler ve uygulama içi bildirimler', 'Yetkili kişi belgeye uygun bir kullanıcı atayabilir. Aday listesi, belge kendisine atandığında onu görebilecek kullanıcılarla sınırlıdır. Atama tek başına bir izin veya alan üyeliği oluşturmaz. Kullanıcı Bana atananlar bölümünü veya bildirim düğmesini kullanarak görevine ulaşabilir. Sistem onay ve iade sonuçlarını, kalıcı dosya işleme hatalarını ve uygun süre hatırlatmalarını uygulama içinde bildirir. Bu sürümde bu bildirimler e-posta gönderimi değildir. Kullanıcı kendi bildirim kategorilerini açıp kapatabilir. Yetki geri alındığında bildirim de belgenin başlığını veya varlığını göstermeye devam etmez. Bildirimin gelmesi bir erişim hakkı anlamına gelmez.');
  flow(s, ['Uygun kullanıcı\ngöreve atanır', 'Bildirim veya\ngörev kuyruğu', 'Yetkili belge\ndetayı açılır']);
  text(s, 'Örnek: Deniz kontrol raporunu kendi görevlerinden açar. Başka kabul belgelerini görmez.', 72, 450, 1110, 140, 32, C.muted);
}
// 24
{
  const s = slide('Dosya nerede saklanır?', 'Dosyanın kendisi Nextcloud üzerinde ilgili FileHub alanının sistem klasöründe saklanır. Belge bilgileri, sürümler ve süreç kayıtları uygulama veritabanında tutulur. Kullanıcı bu teknik klasörü normal dosya gezgininden açmaz. Yönetilen belgeye Belge Merkezi veya yetkili Belge Kabul görünümü üzerinden ulaşır. Bu koruma dosyayı ham dosya yolu veya public bağlantıyla belge yetkisini aşarak okumayı engeller. Normal ortak alan dosyaları eski dosya işlemleriyle çalışmayı sürdürür. ZIP arşivi de yönetilen belgeleri güncel indirme yetkisi ve temiz tarama kanıtıyla değerlendirir. Dosyanın bir ortak alanda durması, herkese açık olduğu anlamına gelmez.');
  const a = node(s, 'FileHub kullanıcı ve alan yapısı', 72, 187, 1136, 85);
  const b = node(s, 'Belge kaydı\nBilgiler, sürümler ve kararlar\nUygulama veritabanı', 72, 370, 504, 160);
  const c = node(s, 'Belge dosyası\nKorunan sistem klasörü\nNextcloud', 704, 370, 504, 160);
  connect(s, a, b, 'bottom', 'top'); connect(s, a, c, 'bottom', 'top');
  text(s, 'Belge dosyasına ulaşırken uygulama güncel belge iznini kontrol eder.', 72, 588, 1100, 65, 28, C.muted);
}
// 25
{
  const s = slide('Yükleme ve taşıma sırasında güvenlik', 'Dosya sistemi ile belge veritabanı farklı servislerdir. Bu nedenle yükleme veya taşıma sırasında bağlantı kesilebilir. Sistem işlem niyetini ve gerekli kota rezervasyonunu kalıcı kayda alır. Belirsiz bir sonuçta kullanıcı dosyasını tahmin ederek silmez, işlemi kontrol ve kurtarma sürecine ayırır. Kullanıcı hatayı gördüğünde aynı dosyayı rastgele farklı alanlara tekrar tekrar yüklemek yerine durumunu yenilemeli ve kalıcı hata varsa yöneticiye bildirmelidir. Bu mekanizma sağlayıcının günlük tam sunucu yedeğiyle aynı iş değildir. ZIP arşivi de canlı belge sürecinin veya tam yedeğin yerine geçmez. Bu önlemler sıfır hata veya sıfır veri kaybı garantisi değildir.');
  prose(s, ['Sistem, yükleme ve taşımanın sonucunu kalıcı işlem kayıtlarıyla takip eder.', 'Belirsiz sonuçta dosyayı körlemesine silmez. Kontrol ve kurtarma için kaydı korur.', 'ZIP arşivi, belge süreç kaydı ve sağlayıcı yedeği farklı ihtiyaçları karşılar.'], 180, 31, 145);
}
// 26
{
  const s = slide('Arşiv ve saklama politikası', 'Yetkili kullanıcı belgenin süreç durumunu arşivleyebilir. Kayıt arşivi, dosyayı fiziksel silme işlemi değildir. Sistem yöneticisi belge türüne göre saklama süresini, başlangıç ölçütünü veya süresiz saklamayı tanımlar. Kurum henüz kesin süre belirlemediği için uygulama varsayımsal bir İK veya teknik belge süresi dayatmaz. Alan sahibi gerekçeyle uygun politikayı belgeye bağlar. Saklama kilidi ilgili işlemleri sınırlar. Süre dolduğunda aday raporu değerlendirme ihtiyacını gösterir. Farklı kişiler inceleme ve onay verebilir. Bu sürüm fiziksel belge imhası yapmaz ve açılabilecek bir belge silme yürütücüsü içermez. Onaylanan saklama incelemesi de dosyayı silmez.');
  flow(s, ['Tür politikasını\ntanımlama', 'Belgeye gerekçeli\npolitika bağı', 'Aday raporunu\ndeğerlendirme', 'Farklı kişilerle\ninceleme']);
  text(s, 'Bu sürüm belge dosyalarını fiziksel olarak imha etmez.', 72, 447, 1136, 95, 37, C.navy, true);
  text(s, 'Saklama sürelerini kurum belirler. Eski belgeye otomatik süre atanmaz.', 72, 572, 1110, 70, 27, C.muted);
}
// 27
{
  const s = slide('Uçtan uca İK örneği', 'Elif, eğitim kuruluşundan gelen PDF katılım belgesini özel İK kabul alanına yükler. İşleme sonrası türü ve gerekli bilgileri kontrol eder. İK alanına yönlendirme yetkisi varsa belgeyi aynı kayıtla hedefe geçirir. Uygun kullanıcı belgenin çalışan ve eğitim bilgilerini inceler. Tanımlı akışın nihai onayı ilgili sürümü onaylı referans yapar. Eğitim başlığında düzeltme gerekirse yeni çalışma sürümü oluşturulur ve önceki onaylı sürüm korunur. Süreç tamamlandığında yetkili kişi kaydı arşivleyebilir ve kurumun tanımladığı saklama politikasını gerekçeyle bağlayabilir. Bu örnek herhangi bir yasal saklama süresi belirtmez. Çalışanla ilgili hassas kayıtlar şirket genelinde açık alanlara aktarılmaz.');
  const a = flow(s, ['Katılım PDF’si\nözel kabule gelir', 'Tür ve eğitim\nbilgileri kontrol edilir', 'Yetkili İK\nalanına yönlenir'], 190);
  const b = ['Arşiv ve kurum\npolitikası uygulanır', 'Gerekirse revizyon\nçalışması açılır', 'Tanımlı inceleme\nve onay tamamlanır'].map((v, i) => node(s, v, 72 + i * 390, 414, 356, 120));
  connect(s, a[2], b[2], 'bottom', 'right');
  connect(s, b[2], b[1], 'left', 'right'); connect(s, b[1], b[0], 'left', 'right');
  text(s, 'İş akışı ve saklama kuralları, kurumun tanımladığı politikaya göre uygulanır.', 72, 604, 1136, 49, 24, C.muted);
}
// 28
{
  const s = slide('Uçtan uca Teknik Ofis örneği', 'Sahadan Km 12+400 ray hattı kontrol raporu gelir. Yetkili kullanıcı dosyayı özel kabul alanına yükler. Tür ve hat kesimi bilgilerini doğrular, hedef Teknik Ofis alanına yönlendirir. Hazırlayan ölçüm tutanağını ayrı belge olarak rapora bağlar. İnceleyen eksik tarih görürse gerekçeli iade verir. Hazırlayan düzeltir ve yeniden tanımlı akışa gönderir. Nihai onaydan sonra sürüm referansı nettir. Yeni ölçüm veya teknik değişiklik gelirse yetkili kullanıcı önce Revizyon oluştur işlemini seçer. Ardından yeni çalışmaya yeni dosya sürümünü yükler. Onaylı belgeye doğrudan yeni sürüm yüklenmez. Önceki onaylı rapor ve onun karar geçmişi korunur. Teknik değerlendirmeyi ekip yapar, sistem kayıt ve süreç bağlarını yönetir.');
  const a = flow(s, ['Hat raporu\nkayda girer', 'Teknik Ofis\nalanına yönlenir', 'Ölçüm tutanağı\nrapora bağlanır'], 190);
  const b = ['Yeni ölçüm gelirse\nrevizyon açılır', 'İnceleme ve\nonay tamamlanır', 'Kontrol gerekçesiyle\ndüzeltme yapılır'].map((v, i) => node(s, v, 72 + i * 390, 414, 356, 120));
  connect(s, a[2], b[2], 'bottom', 'right'); connect(s, b[2], b[1], 'left', 'right'); connect(s, b[1], b[0], 'left', 'right');
  text(s, 'Teknik değerlendirmeyi ekip yapar. Sistem belgeyi ve süreç geçmişini yönetir.', 72, 604, 1136, 49, 24, C.muted);
}
// 29
{
  const s = slide('Günlük kullanımda dört kısa örnek', 'Bu kısa örnekler kullanıcıların kendi işine uyarlayabileceği durumları gösterir. İK çalışanı eğitim kaydını ararken başlık, tür ve tarih filtresini kullanır. Teknik Ofis aynı rapora yeni ölçüm ekleyecekse ayrı bir bağımsız belge açmak yerine sürüm işlemleriyle çalışır. Rapor onaylıysa önce Revizyon oluştur işlemiyle çalışma açılır. Yeni dosya ancak bu çalışmaya yüklenir, onaylı belgeye doğrudan yeni sürüm yüklenmez. Onaycı eksik bilgi bulursa belgeyi gerekçeli iade eder. Alanın üyesi olmayan görevli kişi uygun belge yetkisiyle Belge Kabulde yalnız ilgili kaydı görür. Görünen düğmeler kullanıcının rolüne ve kayıt durumuna bağlıdır. Bir düğmenin görünmemesi her zaman sistem hatası değildir.');
  table(s, [['Durum', 'Kullanıcının yapacağı işlem'], ['İK eğitim kaydını arıyor', 'Başlık, tür ve tarih filtrelerini kullanır.'], ['Teknik Ofis yeni ölçüm ekliyor', 'Onaylıysa revizyon açar, yeni sürümü yükler.'], ['Onaycı eksik bilgi görüyor', 'Gerekçe yazar ve iade işlemini seçer.'], ['Görevli kabul alanının üyesi değil', 'Yalnız belge yetkisi kapsamındaki kaydı açar.']], [434, 702], 180, 414, 25);
}
// 30
{
  const s = slide('Kullanıcıya ve şirkete katkı', 'Yeni yapının değerini ölçülmemiş hız veya maliyet yüzdeleriyle anlatmıyoruz. Somut olarak dosyanın yanında tür ve kurumsal bilgi bulunuyor. Onaylı sürüm ile yeni çalışma ayrılıyor. Belge Kabulden hedef alana geçerken kimlik ve geçmiş korunuyor. İşlem izinleri belgenin kapsamında uygulanıyor. Kullanıcı doğru kaydı bulabilir ve kendi görevine odaklanabilir. Yönetim de yetkisi dahilinde süreç ve karar geçmişini takip edebilir. Katalog, departmanların ihtiyacına göre yönetilebildiği için yeni türler kod değişikliği beklemeden tanımlanabilir. Kullanım başladıktan sonra gerçek süre ve kalite etkisi ayrıca ölçülebilir.');
  table(s, [['Günlük ihtiyaç', 'Yeni yapının karşılığı', 'Kullanıcı için sonuç'], ['Doğru belgeyi bulmak', 'Tür ve bilgiyle yetkili arama', 'Aynı kayıt üzerinden çalışma'], ['Sürümü karıştırmamak', 'Çalışma ve onaylı sürüm ayrımı', 'Referansın ne olduğu belli'], ['Belgeyi devretmek', 'Kimliği koruyan yönlendirme', 'Geçmişi tekrar kurmama'], ['Görevi ve kararı izlemek', 'Kuyruk, karar ve işlem geçmişi', 'Sürecin nerede olduğu açık']], [290, 445, 401], 180, 414, 24);
}
// 31
{
  const s = slide('Kullanım ve devreye alma sınırları', 'Bu sunum yerel geliştirilmiş ürünün özelliklerini ve kullanımını anlatıyor. Canlıya geçiş aynı sürümün ERP, proxy, PM2, migration ve operasyon kabulünden ayrı değildir. Sunum canlıya yayın yapıldığını söylemez. AI sınıflandırması, AI incelemesi ve Gmail alımı ayrı seçeneklerdir ve varsayılan kapalı profilde anlatılan manuel akış çalışır. Fiziksel belge imhası kapalıdır. Şirkete açık alan yalnız onaylı belge yayın alanı olarak davranmaz. Kurum türleri, alanları, rolleri ve saklama sürelerini kendi ihtiyacına göre yapılandırmalıdır. ZIP arşivi için ilk toplam kapasite bütçesi 20 GiB seçilmiştir, canlı ayarlar bu sunum nedeniyle değişmez. Koşullu bağımlılık risk kabulü 20 Ekim 2026 saat 00.00 İstanbul zamanına kadar açıktır ve giderilmiş açık gibi sunulmamalıdır.');
  prose(s, ['Yerel uygulama geliştirmesi ile canlı sunucuya geçiş ayrı kabul adımlarıdır.', 'AI ve Gmail varsayılan kapalıdır. Manuel belge yükleme ve kabul akışı kullanılabilir.', 'Fiziksel imha kapalıdır. Kurum, türleri ve erişim politikalarını ayrıca tanımlar.'], 180, 31, 145);
}
// 32
{
  const s = slide('Belgenin bütün süreci aynı kayıtta', 'Kapanış. Eğitim katılım belgesi ile hat kontrol raporu farklı işlerdir, fakat ikisi de kaydı, dosyası, bilgileri, sürümleri ve yetkili kararlarıyla yönetilir. Belge Kabul, gelen dosyanın doğru sürece girmesine yardımcı olur. Belge Merkezi günlük kullanım ve takibi sağlar. FileHub mevcut kullanıcı ve depolama temelini sürdürür. Yetkili kişi bir görev kaydını görmek için bütün özel alanın açılmasına ihtiyaç duymaz. Yeni çalışma geçmişi silmez ve nihai onay genel erişim izniyle aynı şey değildir. Böylece katılımcı sistemin belge yaşam döngüsünü nasıl yönettiğini somut örnekler üzerinden anlayabilir. Sorularda eğitim kaydı veya Teknik Ofis raporu senaryosuna dönülebilir.', true);
  text(s, 'Belge Kabul, gelen dosyanın doğru sürece girmesini sağlar.', 72, 221, 1100, 108, 37, C.white, true);
  text(s, 'Belge Merkezi, dosyayı bilgileri ve geçmişiyle birlikte yönetir.', 72, 362, 1100, 114, 37, C.white, true);
  text(s, 'Kullanıcı kendi yetkisi kapsamındaki belge ve görevlerle çalışır.', 72, 539, 1090, 93, 31, C.white);
}

await fs.mkdir(path.join(build, 'renders'), { recursive: true });
await fs.mkdir(path.dirname(output), { recursive: true });
const candidate = path.join(build, 'candidate.pptx');
await (await PresentationFile.exportPptx(p)).save(candidate);
const validation = await finalizePresentation({
  workspaceDir: root, candidatePath: candidate, finalPath: output, pythonExecutable: python,
  integrityValidatorPath: path.join(skill, 'container_tools/inspect_presentation_package_integrity.py'),
  layoutValidatorPath: path.join(skill, 'container_tools/inspect_presentation_layout_geometry.py'),
  layoutArgs: ['--expected-slide-size-emu', '12192000,6858000', '--validate-bullet-geometry', '--validate-heading-fit', ...tableOwners.flatMap(n => ['--require-native-table-slide', String(n)])],
  fontPolicy: { basis: 'design', families: [font] }, requiredNativeTableOwnerSlides: tableOwners,
  requiredNativeChartOwnerSlides: [], verifyArtifactToolImport: true,
  receiptPath: path.join(build, path.basename(output) + '.validation.json'),
});
const final = await PresentationFile.importPptx(await FileBlob.load(output));
for (let i = 0; i < final.slides.items.length; i += 1) {
  const png = await final.export({ slide: final.slides.items[i], format: 'png', scale: 1.5 });
  await fs.writeFile(path.join(build, 'renders', `slide-${String(i + 1).padStart(2, '0')}.png`), new Uint8Array(await png.arrayBuffer()));
}
await fs.writeFile(path.join(build, 'presentation-proto.json'), JSON.stringify(p.toProto()));
console.log(JSON.stringify({ output, slides: number, font, tableOwners, validation, renders: path.join(build, 'renders') }));
