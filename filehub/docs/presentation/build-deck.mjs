import fs from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Presentation, PresentationFile, FileBlob} from '@oai/artifact-tool';

const root=process.cwd();
const build=path.join(root,'.local/presentation-build');
const skill=process.env.FILEHUB_PRESENTATION_SKILL_DIR;
const python=process.env.FILEHUB_PRESENTATION_PYTHON;
if(!skill||!python)throw new Error('FILEHUB_PRESENTATION_SKILL_DIR and FILEHUB_PRESENTATION_PYTHON are required.');
const screens=process.env.FILEHUB_PRESENTATION_SCREENS||path.join(build,'screens');
const output=process.env.FILEHUB_PRESENTATION_OUTPUT||path.join(root,'artifacts/presentations/FileHub-Belge-Merkezi-ve-Kabul.pptx');
const {resolvePresentationFont,finalizePresentation}=await import(pathToFileURL(path.join(skill,'container_tools/artifact_tool_utils.mjs')).href);
const font=resolvePresentationFont({fontFamily:'Arial'});
const C={navy:'#11273B',ink:'#18364D',muted:'#566B7B',orange:'#F39323',white:'#FFFFFF',pale:'#F1F5F8',line:'#D6E0E6'};
const p=Presentation.create({slideSize:{width:1280,height:720}});
let number=0;
const source='Kaynaklar: docs/document-management.md, docs/authorization.md, docs/development.md ve doğrulanan yerel uygulama.';
function text(s,value,x,y,w,h,size=26,color=C.ink,bold=false){const o=s.shapes.add({geometry:'textbox',position:{left:x,top:y,width:w,height:h},fill:'none',line:{fill:'none',width:0}});o.text=value;o.text.style={typeface:font,fontSize:size,color,bold,autoFit:'none'};return o;}
function slide(title,notes,dark=false){dark=dark&&number!==0;const s=p.slides.add();number++;s.background.fill=dark?C.navy:C.white;text(s,title,72,48,1136,number===1?180:100,number===1?56:44,dark?C.white:C.navy,true);text(s,String(number).padStart(2,'0'),1150,668,58,25,16,dark?C.white:C.muted);s.speakerNotes.textFrame.setText(notes+'\n\n'+source);return s;}
function node(s,label,x,y,w=220,h=95){const o=s.shapes.add({geometry:'rect',position:{left:x,top:y,width:w,height:h},fill:C.pale,line:{fill:C.line,width:1}});o.text=label;o.text.style={typeface:font,fontSize:25,color:C.navy,bold:true,alignment:'center',verticalAlignment:'middle',autoFit:'none'};return o;}
function connect(s,a,b,from='right',to='left'){return s.shapes.connect(a,b,{kind:from==='right'?'straight':'elbow',fromSide:from,toSide:to,line:{fill:C.orange,width:3},tail:{type:'arrow',width:'med',length:'med'}});}
function flow(s,labels,y=240){const width=(1136-(labels.length-1)*32)/labels.length;const boxes=labels.map((v,i)=>node(s,v,72+i*(width+32),y,width,110));boxes.slice(1).forEach((b,i)=>connect(s,boxes[i],b));return boxes;}
async function image(s,name,x=72,y=164,w=824,h=490){const crops={'upload.png':'upload-focus.png','kabul.png':'kabul-crop.png','versions.png':'versions-focus.png','history.png':'history-focus.png'};const data=await fs.readFile(path.join(screens,crops[name]??name));s.images.add({blob:new Uint8Array(data),contentType:'image/png',alt:'Gerçek yerel FileHub ekranı, yalnız sentetik örnekler',fit:'contain',position:{left:x,top:y,width:w,height:h}});}
function table(s,values,widths=[260,438,438],top=190,height=380){const t=s.tables.add({rows:values.length,columns:values[0].length,left:72,top,width:1136,height,values,columnWidths:widths});t.borders.assign({fill:C.line,width:1});t.styleOptions={headerRow:true};for(let r=0;r<values.length;r++){t.rows[r].height=height/values.length;for(let c=0;c<values[0].length;c++){const cell=t.getCell(r,c);cell.fill=r===0?C.navy:(r%2?C.white:C.pale);cell.text.style={typeface:font,fontSize:25,color:r===0?C.white:C.ink,bold:r===0};}}return t;}

// 1
{
 const s=slide('FileHub\nBelge Yönetimi','Açılış, yaklaşık 45 saniye. Bu çalışma FileHub içinde Belge Merkezi ve Belge Kabulü ortak bir belge yaşam döngüsünde birleştiriyor. Bugün bir departmana gelen sözleşme üzerinden ilerleyeceğiz. Belgenin nasıl kayda girdiğini, kimin hangi işlemi yapabildiğini, onaylı sürümün nasıl korunduğunu ve değişiklikleri nasıl takip ettiğimizi göreceğiz. Ekran örnekleri yerel uygulamadaki sentetik belgelerdir. Yeni sürümün canlıya geçişi ayrı yayın kabulüne bağlıdır.',true);
 const logo=await fs.readFile(path.join(root,'public/buray-logo.svg'));s.images.add({blob:new Uint8Array(logo),contentType:'image/svg+xml',fit:'contain',position:{left:72,top:536,width:260,height:43},alt:'Buray kurumsal logosu'});
 text(s,'Belge Merkezi ve Belge Kabul',72,306,1000,65,32,C.navy);text(s,'Yönetim ve departman kullanıcıları',72,394,1020,60,24,C.muted);
}
// 2
{
 const s=slide('Belgelerde ortak ihtiyaç','Yaklaşık bir dakika. Örnek bir sözleşmenin e-posta eki, çalışma dosyası ve imzalı kopyası bulunduğunu düşünelim. Çalışan belgenin hangi departmanda olduğunu ve hangi sürümün geçerli olduğunu bilmek ister. Yönetim ise sürecin nerede beklediğini ve yetkili kişilerin hangi kararları verdiğini görmek ister. Bu örnek şirketin mevcut işleyişine ilişkin bir ölçüm değildir. Geliştirmenin çözmek istediği ortak belge ihtiyaçlarını görünür kılar. FileHub zaten dosya ve alan yönetimi sağlıyor. Yeni katman belgenin anlamını ve sürecini bu temel üzerine ekliyor.');
 text(s,'Hangi sürüm geçerli?',72,190,1000,65,42,C.navy,true);text(s,'Belge hangi departmanda?',72,298,1000,65,36,C.ink);text(s,'Kim işlem yapabilir ve süreç nerede bekliyor?',72,406,1090,90,32,C.ink);text(s,'Örnek ihtiyaç: tedarikçi sözleşmesinin çalışma ve onaylı kopyaları',72,582,1100,55,23,C.muted);
}
// 3
{
 const s=slide('Mevcut FileHub ve yeni belge katmanı','Yaklaşık bir dakika. Mevcut FileHub çekirdeğini yeniden yazmadık. Kullanıcılar, ortak alanlar, üyelikler, depolama ve temel kota sistemi yerinde kaldı. Yeni belge katmanı bu yapının üzerinde bir belgeye tür, kurumsal kod, dinamik bilgiler, sürüm geçmişi ve onay akışı ekliyor. Dosya işlemleri ile belge süreçleri aynı şey değildir. Normal ortak dosyalar dosya gezgininde çalışmayı sürdürür. Yönetilen bir belge ise Belge Merkezi ve Belge Kabul akışlarına girer. Aynı oturum ve ortak yetkilendirme temeli kullanıcıya tutarlı bir deneyim sağlar.');
 table(s,[['Konu','Mevcut FileHub temeli','Yeni belge katmanı'],['İçerik','Dosyalar ve ortak alanlar','Tür, kod ve belge bilgileri'],['Çalışma','Alan üyeliği ve dosya işlemleri','Görev, inceleme ve onay'],['Geçmiş','Çekirdek işlem kayıtları','Belge sürümleri ve kararlar'],['Depolama','Nextcloud ve alan kotası','Belgeye bağlı güvenli dosyalar']]);
}
// 4
{
 const s=slide('Ortak belge mimarisi','Yaklaşık bir dakika. Üç bölümün görevini ayıralım. Belge Kabul gelen içeriği karşılar, sınıflandırmayı ve doğru departmana yönlendirmeyi yönetir. Belge Merkezi yetkili kullanıcıların belgelere ulaşmasını ve belge yaşam döngüsünü yürütmesini sağlar. FileHub ortak kullanıcı, alan, dosya ve kota altyapısını sunar. Bunlar ayrı belge kopyaları oluşturan üç silo değildir. Kabulden yönlenen belge aynı kimlikle devam eder, geçmişi korunur. Dosya hedef departmanın alanına taşınabilir. Böylece iş akışının bağlamı değişirken belge takibi kopmaz.');
 const a=node(s,'Belge Kabul\nGelen belge süreci',72,180,360,120),b=node(s,'Belge Merkezi\nBelge yaşam döngüsü',848,180,360,120),c=node(s,'Ortak belge kaydı\nKimlik, bilgiler, sürümler ve kararlar',388,366,504,120),d=node(s,'FileHub\nKullanıcılar, alanlar, Nextcloud ve kota',388,546,504,90);
 connect(s,a,c,'bottom','left');connect(s,b,c,'bottom','right');connect(s,c,d,'bottom','top');
}
// 5
{
 const s=slide('Belge Merkezi','Yaklaşık bir dakika. Bu ekran kullanıcının yetkili olduğu belgelerle çalıştığı ana merkezdir. Başlık, tür ve durum üzerinden belgeye ulaşabilir, gelişmiş filtrelerle aramayı daraltabilir. İçerikten arama temiz ve işlenmiş güncel sürümün metnini kullanır. Sayfa gezinmesi kayıtları kontrollü getirir. Gizli veya erişilemeyen belgeler arama sonuçlarında ve toplamlarında görünmez. Bir belgeyi açınca bilgileri, dosyası, sürümleri, ilişkileri ve işlemleri aynı detay ekranında izlenir. Yönetici rolü tek başına tüm özel belgelere erişim sağlamaz.');
 await image(s,'merkez.png');text(s,'Yetkili belgelerde arama',930,200,278,100,30,C.navy,true);text(s,'Tür, durum ve kurumsal bilgilerle filtreleme\n\nBelge detayına tek noktadan erişim',930,342,278,240,25,C.muted);
}
// 6
{
 const s=slide('Belge oluşturma ve yükleme','Yaklaşık bir dakika. Kullanıcı önce belge oluşturabileceği alanı seçer, dosyayı ekler ve belge bilgilerini tamamlar. Dosya biçimi, imzası ve boyutu sunucuda kontrol edilir. Production profilinde antivirüs temiz kanıtı olmadan dosya kabul edilmez. Scanner erişilemiyorsa kontrol atlanmaz. Başarılı kayıt belge numarası, sürüm, dosya işi ve gerekli kota değişimini birlikte oluşturur. Metin çıkarımı ayrı worker ile sürer. Kullanıcının ekranı kapatması bu sunucu işini durdurmaz. Buradaki oluşturma belge kaydı oluşturmadır, tam bir Word düzenleyicisi değildir.');
 flow(s,['Alan ve tür\nseçimi','Dosya ve\nbilgiler','Güvenli\ndoğrulama','Belge kaydı\nve işleme']);text(s,'Dosya kabulü, kurumsal bilgi kaydı ve metin işleme ayrı sorumluluklardır',72,446,1100,100,30,C.muted);
}
// 7
{
 const s=slide('Türüne uygun belge bilgileri','Yaklaşık 50 saniye. Yükleme formu seçilen belge türünün alanlarını kullanır. Örneğin sözleşmede sözleşme tarafı ve bitiş tarihi, farklı bir türde tutar veya belge referansı istenebilir. Bunlar kurumun tanımlayacağı alan örnekleridir. Kullanıcı zorunlu alanları görür, yanlış girdide anlaşılır doğrulama mesajı alır. Aynı form ve doğrulama Belge Merkezinde ve Belge Kabulde kullanılır. Böylece aynı belge türü iki ekranda farklı kurallarla kayda girmez. Alanın hassaslığı ve saklanacak veri ihtiyacı katalog tanımlanırken düşünülmelidir.');
 text(s,'Türün alanları ve zorunlu bilgi kontrolü, Merkez ve Kabulde ortak',72,174,1136,70,28,C.muted);await image(s,'upload.png',72,286,1136,350);
}
// 8
{
 const s=slide('Belge Kabul','Yaklaşık bir dakika. Belge Kabul bir departmana henüz yerleştirilmemiş gelen belgeyi ele alır. Gelen kayıtlar yetkili kullanıcıya kuyruk halinde gösterilir. Kullanıcı dosya işleme durumunu, sınıflandırma önerisini ve hedef departmanı değerlendirebilir. Yönlendirme belgenin kimliğini ve geçmişini korur. Hedef alana yazma yetkisi gerekir. Otomatik yönlendirme yalnız uygun kural ve güvenlik koşullarında çalışır. Eksik, düşük güvenli veya hassas içerik insan kontrolüne ayrılır. Bu sürümde Gmail alımı varsayılan kapalıdır. Ekrandaki manuel dosya kabul akışı dış e-posta hesabına bağımlı değildir.');
 text(s,'Kontrol gereken kayıtta kullanıcı belge türünü ve yetkili hedefi seçer',72,174,1136,95,30,C.navy,true);await image(s,'kabul.png',72,300,1136,270);text(s,'Gerçek yerel ekran. Tür ve hedef seçildi, yönlendirme henüz uygulanmadı.',72,607,1136,42,23,C.muted);
}
// 9
{
 const s=slide('Sınıflandırma ve yönlendirme','Yaklaşık bir dakika. Kural tabanlı sınıflandırma belge türü ve departman önerisi üretir. Öneri kesin doğruluk iddiası değildir. Otomatik kural, yeterli sınıflandırma güveni, tamamlanmış metin okuma, uygun gizlilik ve hedefe yazma yetkisi birlikte sağlanmalıdır. Personel ve gizli belgeler bu otomatik geçişe girmez. Diğer kayıtlar kontrol kuyruğunda kalır ve kullanıcı türü ve hedefi seçerek yönlendirir. Yapay zekâ sınıflandırması ayrı, varsayılan kapalı bir seçenek olduğu için bugün gösterilen akışı onun açık olmasına bağlamıyoruz.');
 const a=node(s,'İşlenmiş gelen belge',72,210,260,110),b=node(s,'Kural ve güvenlik\nkoşulları',408,210,300,110),c=node(s,'Uygun koşullar\nYetkili departmana geçiş',848,180,360,120),d=node(s,'Kontrol gereken belge\nKullanıcı tür ve hedef seçer',848,410,360,120);connect(s,a,b);connect(s,b,c);connect(s,b,d,'bottom','left');text(s,'Otomatik geçiş bütün belgeler için varsayılan değildir',72,568,730,70,27,C.muted);
}
// 10
{
 const s=slide('Kurumsal belge kodları','Yaklaşık bir dakika. Kod şeması kurumun numaralandırma dilini merkezi olarak yönetir. Sabit ifade, tür, departman, UTC yıl ve sıra gibi segmentler kullanılabilir. Kurum varsayılanı veya tür bazlı şema tanımlanır. Örnekteki SOZ sabiti ve departman segmenti kurumsal tasarım örneğidir, zorunlu ürün formatı değildir. Yeni kodlar kontrollü sayaçtan oluşur. Şema değişikliği eski belge numaralarını yeniden yazmaz. Manuel kod kullanılacaksa kurum politikası izin vermeli ve gerektiğinde kullanıcı gerekçe vermelidir.');
 text(s,'SOZ-SAT-2026-000012',72,185,1110,90,58,C.navy,true);table(s,[['Segment','Örnekteki anlam','Yönetim yaklaşımı'],['SOZ','Sözleşme ana kategorisi','Sabit veya tür segmenti'],['SAT','Satın Alma alt ayrımı','Departman segmenti'],['2026','Kayıt yılı','Yıl segmenti'],['000012','Sıra','Kontrollü, atomik üretim']],[220,430,486],310,290);text(s,'Örnek kod tasarımı. Kurum şemayı kendi ihtiyacına göre tanımlar.',72,617,1100,35,21,C.muted);
}
// 11
{
 const s=slide('Ana kod, alt kod ve belge ilişkileri','Yaklaşık bir dakika. Ana kod ve alt kod yaklaşımı kod şemasının kurumsal segment tasarımıdır. Üründe koddan bağımsız bir belge ilişki modeli de vardır. Bir sözleşme ile eki arasındaki içerir bağı gerçek belge hiyerarşisini gösterir. Atıfta bulunur, yerine geçer ve ilgili belge bağları farklı iş ihtiyaçlarını karşılar. Kod metnindeki ortak önek otomatik bir üst alt ilişkisi oluşturmaz. Kullanıcı ilişki kurarken her iki belge üzerinde gerekli yetkiye sahip olmalıdır. Gizli hedefler ilişki listesinden sızmaz. Bağlantıyı kaldırmak hedef belgeyi silmez.');
 const a=node(s,'Ana belge\nTedarikçi sözleşmesi',388,170,504,110),b=node(s,'Alt belge\nTeknik şartname',72,390,340,110),c=node(s,'Alt belge\nTeslimat eki',458,390,340,110),d=node(s,'İlgili belge\nSatın alma kaydı',868,390,340,110);connect(s,a,b,'bottom','top');connect(s,a,c,'bottom','top');s.shapes.connect(a,d,{kind:'elbow',fromSide:'right',toSide:'top',line:{fill:C.orange,width:3},head:{type:'arrow',width:'med',length:'med'},tail:{type:'arrow',width:'med',length:'med'}});text(s,'Kod sınıflandırması ile belge bağlantıları birbirinden bağımsızdır',72,573,1136,65,29,C.muted);
}
// 12
{
 const s=slide('Sürüm ve revizyon yönetimi','Yaklaşık bir dakika. Dosya güncellemesi ile metadata güncellemesi yeni sürüm kaydı bırakır. Metadata değişimi fiziksel dosyayı çoğaltmak zorunda değildir. Nihai onay ilgili sürümü onaylı sürüm olarak sabitler. Yeni bir çalışma veya revizyon açıldığında önceki onaylı sürüm korunur. Yeni çalışma tekrar gerekli akıştan geçer. Önceki sürüme dönmek geçmişi silmek yerine yeni taslak oluşturur. Bu ayrım kullanıcının güncel çalışma dosyası ile yürürlükteki onaylı belgeyi karıştırmasını önler. Ayrı bir PUBLISHED durum veya bağımsız yayın butonu olduğunu iddia etmiyoruz.');
 flow(s,['Onaylı sürüm 1\nKorunur','Yeni taslak\nveya revizyon','İnceleme ve\nyeniden onay','Onaylı sürüm 2\nYeni referans']);text(s,'Her değişiklik geçmişte kalır. Çalışma sürümü ile onaylı sürüm ayrıdır.',72,456,1100,110,31,C.muted);
}
// 13
{
 const s=slide('Belge detayında sürüm geçmişi','Yaklaşık 50 saniye. Sürümler bölümü aynı belgenin geçmiş kayıtlarını gösterir. Kullanıcı hangi sürümü görüntülediğini görür ve izinli sürümün dosyasına ulaşır. Belge detayında yeni taslak üzerinde çalışılıyorsa önceki onaylı sürümün korunduğu açıkça belirtilir. Belge kabul ve yayın tarihleri kullanıcı tarafından serbestçe değiştirilecek metadata alanları değildir. İlgili süreç olayından oluşur ve görünümde salt okunurdur. Bu sayede sürümün dosyası, belge bilgilerinin o andaki hali ve işlem bağlamı birlikte takip edilir.');
 text(s,'Yeni taslak üzerinde çalışırken önceki onaylı sürüm korunur',72,172,1136,75,30,C.navy,true);await image(s,'versions.png',72,257,1136,363);text(s,'Gerçek örnek: çalışma sürümü 2, korunan onaylı sürüm 1',72,630,1120,36,23,C.muted);
}
// 14
{
 const s=slide('Dinamik alanların yönetimi','Yaklaşık bir dakika. Sistem yöneticisi belge türüne göre alan tanımlayabilir. Metin, sayı, tarih, seçim veya doğru yanlış gibi yedi alan tipi desteklenir. Zorunluluk, sınır ve seçenek listesi sunucuda da uygulanır. Katalog değişikliği yeni şema sürümü açar. Eski belge kendi şema sürümünü ve snapshotını korur, sessizce yeni zorunlu alanlara tabi olmaz. Yeni şemaya geçiş açık bir işlemdir. Örnekteki alanlar kurumun tanımlayabileceği örneklerdir. Hassas alanların değerleri işlem kaydında açıkça gösterilmez.');
 table(s,[['Örnek tür','Tanımlanabilecek alan','Kontrol'],['Sözleşme','Sözleşme tarafı','Zorunlu metin'],['Sözleşme','Bitiş tarihi','Tarih'],['Fatura','Toplam tutar','Sayısal sınır'],['Teknik belge','Proje aşaması','Seçim listesi']]);text(s,'Her belge, kayda girdiği alan şemasını geçmişiyle birlikte korur',72,613,1100,40,24,C.muted);
}
// 15
{
 const s=slide('Kullanıcılar, roller ve iş akışı','Yaklaşık bir dakika. Belge türüne ve birime göre tanımlı süreçlerde hazırlayan, inceleyen, kontrol eden ve onaylayan farklı sorumluluklar üstlenir. Birimsiz alanlarda daha sade tek adımlı onay bulunur. Rolün adı tek başına bir belgedeki bütün işlemlere yetki vermez. Kullanıcının birim kapsamı, belgeye erişimi ve bulunduğu adım birlikte kontrol edilir. Bir kişinin hazırlayıp kendisinin onaylaması gibi görev ayrılığı ihlalleri test edilmiştir. Kullanıcı yalnız o anda yapabileceği işlemleri görür. Sistem yöneticisinin katalog ve kullanıcı yönetimi yetkisi özel belge içeriğine otomatik erişim değildir.');
 table(s,[['Sorumluluk','Kullanıcı işlemi','Sonraki aşama'],['Hazırlayan','Bilgi ve dosyayı tamamlar','İncelemeye veya onaya gönderir'],['İnceleyen','Belgeyi değerlendirir','Kontrole iletir veya iade eder'],['Kontrol eden','İlgili kontrolü yürütür','Onaya iletir veya geri gönderir'],['Onaylayan','Karar verir','Onay, iade veya ret']],[255,455,426]);
}
// 16
{
 const s=slide('Erişim kontrolleri','Yaklaşık bir dakika. Her hassas belge isteği sunucuda merkezi erişim kontrolünden geçer. Alan üyeliği veya birim rolü, gizlilik seviyesi ve belgeye özel izinler birlikte değerlendirilir. Açık bir erişim reddi başka geniş bir izinle aşılmaz. Kapalı alan ve saklama kilidi bazı işlemleri durdurur. Kontrol listeleme, arama, dosya indirme, ilişkiler ve arşivde de geçerlidir. Gizli bir belgeyi menüde saklamak tek başına güvenlik değildir. Kurumun onaylı özel hesap politikası korunur. Bu nedenle bütün hesaplar için istisnasız aynı erişim veya loglama iddiası kullanmıyoruz.');
 flow(s,['Kullanıcı\nve kapsam','Alan ve belge\nyetkisi','Gizlilik ve\naçık kısıtlar','İşleme özel\nkarar']);text(s,'Yetki yalnız ekranda değil, her istekte sunucuda kontrol edilir',72,446,1090,115,36,C.navy,true);
}
// 17
{
 const s=slide('İşlem geçmişi ve loglama','Yaklaşık bir dakika. Belge etkinliği kimin hangi yetkili işlemi ne zaman yaptığını kurumun audit politikası kapsamında gösterir. Metadata değişimlerinde alan farkları, sürümler ve gerekçeler izlenebilir. Hassas değerler redakte edilir. İş akışı kararları ilgili sürüme bağlanır. Olağan işlem kayıtları veritabanında append-only korumaya sahiptir. Kullanıcının onayladığı özel hesap log muafiyetleri korunmuştur. Dosya commit ve kurtarma kanıtları aktör kimliği içermeyen ayrı teknik makbuzlarla korunur. Böylece log politikasındaki istisna, dosyanın commit edildiğine ilişkin teknik kanıtı ortadan kaldırmaz.');
 text(s,'Kararlar ve değişiklikler ilgili sürümün geçmişinde görünür',72,172,1136,75,30,C.navy,true);await image(s,'history.png',72,257,1136,363);text(s,'Kurumun log politikası uygulanır. Hassas alan değerleri gizlenir.',72,630,1120,36,23,C.muted);
}
// 18
{
 const s=slide('FileHub entegrasyonu','Yaklaşık bir dakika. Belgeler aynı FileHub kullanıcı ve alan yapısını kullanır. Fiziksel dosyalar Nextcloud’da, belge bilgileri ve süreç kayıtları PostgreSQL’de tutulur. Belge dosyalarının sistem klasörü normal dosya gezgini ve public link yollarından doğrudan kullanılamaz. Belgeye erişim merkezi izin kontrolünden geçer. Ortak alan ZIP arşivi DMS belgelerini güncel indirme yetkisi ve temiz tarama kanıtıyla değerlendirir. Normal ortak dosyaların hepsi otomatik belge kaydına dönüşmez. Eski dosya kullanım biçimi sürer, belge yönetimi kayda alınan belgeler için yeni bir katman oluşturur.');
 const a=node(s,'Ortak kullanıcı ve alan yapısı',72,188,1136,85),b=node(s,'Belge bilgileri\nSürümler ve kararlar\nPostgreSQL',72,355,504,165),c=node(s,'Fiziksel dosyalar\nAlan kotası ve kontrollü ZIP\nNextcloud',704,355,504,165);connect(s,a,b,'bottom','top');connect(s,a,c,'bottom','top');text(s,'Normal dosyalar kendi akışında, yönetilen belgeler ortak belge kaydında çalışır',72,587,1100,70,27,C.muted);
}
// 19
{
 const s=slide('Depolama tutarlılığı ve kurtarma','Yaklaşık bir dakika. Dosya sunucusu ve uygulama veritabanı ayrı sistemler olduğu için işlem yarıda kesilebilir. Kalıcı işlem günlüğü yazım veya taşıma niyetini ve kota rezervasyonunu kalıcı kaydeder. Kurtarma belirsiz sonucu tahmin ederek kullanıcı dosyasını silmez. Commit edilmiş dosyanın teknik makbuzu korunur. Sınırlı observer eksik, boyutu uyuşmayan ve bilinmeyen dosyaları raporlar. Bu gözlem otomatik sayaç onarımı veya tam checksum taraması değildir. Gerçek servislerde ayrılmış sentetik klasörlerle PUT rollback ve alanlar arası MOVE telafisi doğrulandı. Bu çalışma sınırsız ölçek veya sıfır veri kaybı garantisi vermez.');
 flow(s,['Kalıcı işlem\nve rezervasyon','Dosya yazımı\nveya taşıma','Birlikte\nkayıt tamamlama','Kanıtlı kontrol\nve telafi']);text(s,'Belirsiz sonuçta dosya korunur ve işlem incelemeye ayrılır',72,448,1090,100,34,C.navy,true);
}
// 20
{
 const s=slide('Saklama politikası ve dosyaları koruyan profil','Yaklaşık bir dakika. Kurum şu an belge türü bazlı saklama sürelerini belirlemediği için varsayımsal süreler yüklemedik. Yönetici tür başına süre, başlangıç ölçütü veya süresiz saklama tanımlayabilir. Alan sahibi uygun politikayı gerekçeyle belgeye bağlar. Saklama kilidi önce gelir. Yetkili aday raporu değerlendirme gerektiren kayıtları gösterir. Farklı kişilerin inceleme onayları ve değiştirilemez kanıtı vardır. Kullanıcı kararıyla bu sürüm fiziksel belge imhası yapmaz ve açılabilecek bir imha yürütücüsü yoktur. ZIP paketinin süre sonu temizliği ile belge imhası farklı süreçlerdir.');
 flow(s,['Tür bazlı\npolitika','Belgeye açık\npolitika bağı','Yetkili aday\ndeğerlendirmesi','Farklı kişilerle\ninceleme']);text(s,'Bu sürüm belge dosyalarını fiziksel olarak imha etmez',72,454,1136,110,38,C.navy,true);
}
// 21
{
 const s=slide('Örnek belge yaşam döngüsü','Yaklaşık iki dakika. Sentetik tedarikçi sözleşmesi Belge Kabule yüklenir. Tarama ve metin işleme tamamlanır. Kullanıcı türü, gerekli alanları ve yazma yetkisi olan departmanı seçer. Belge aynı kimlikle departman alanına geçer. Tanımlı iş akışına göre inceleme, kontrol ve onay gerçekleşir. Nihai onay belirli sürümü onaylı referans yapar. Sözleşme şartları değişirse yeni revizyon açılır, eski onaylı sürüm korunur ve yeni çalışma tekrar onaydan geçer. İş bitince yetkili kişi arşivleyebilir. Birimsiz akışta daha kısa tek adımlı onay kullanılır. Satınalma veya Hukuk hedefi kurumun kuralına ve kullanıcının yetkisine bağlıdır.');
 const top=flow(s,['Kabule yükleme','Sınıflandırma\nve kontrol','Departmana\nyönlendirme'],190),bottom=['İnceleme ve onay','Revizyon\nve yeniden onay','Arşiv ve\nsaklama'].map((v,i)=>node(s,v,72+i*390,410,356,110));connect(s,top[2],bottom[0],'bottom','top');connect(s,bottom[0],bottom[1]);connect(s,bottom[1],bottom[2]);text(s,'Örnek senaryo. Adımlar tanımlı belge türü ve birim akışına göre değişir.',72,610,1120,45,23,C.muted);
}
// 22
{
 const s=slide('Yerel doğrulama ve yayın profili','Yaklaşık bir dakika. Uygulamanın son aynı sürüm yerel kapısında 164 unit, 61 entegrasyon ve 33 farklı işlevsel tarayıcı senaryosu geçti. Bunlar test kapsamı kanıtıdır, hiçbir hatanın olmayacağı garantisi değildir. Gerçek Nextcloud ve ClamAV servisi testleri ayrılmış sentetik klasörlerde yapıldı. Fiziksel belge imhası yoktur, dış AI ve Gmail seçenekleri varsayılan kapalıdır. Arşiv için ilk toplam servis kapasite bütçesi 20 GiB olarak seçildi, canlı ayarlar değiştirilmedi. Canlı veri kopyası alınmadı. Canlı sürümün ERP, proxy, PM2 ve migration kesimi ayrı yayın kabulü ve onay gerektirir. Koşullu bağımlılık riski 20 Ekim 2026 00:00 Europe/Istanbul tarihine kadar açık kabul kapsamındadır.');
 text(s,'Yerel geliştirme ve birleşik test kapısı tamamlandı',72,176,1100,100,39,C.navy,true);text(s,'164 birim testi      61 entegrasyon testi      33 tarayıcı senaryosu',72,296,1110,70,30,C.ink);text(s,'Fiziksel imha kapalı. Dış AI ve Gmail varsayılan kapalı.\n\nCanlıya geçiş ayrı yayın kabulü ve onayına bağlı.',72,415,1100,136,27,C.muted);text(s,'Bağımlılık riski koşullu kabulde. Son tarih: 20 Ekim 2026, 00:00 (İstanbul).',72,606,1136,50,23,C.muted);
}
// 23
{
 const s=slide('Kullanıcıya ve şirkete katkı','Yaklaşık bir dakika. Kullanıcı belgeyi doğru kayıt altında bulur, hangi sürüm üzerinde çalıştığını görür ve bulunduğu adımda yapabileceği işlemi anlar. Departmanlar gelen belgeyi aynı kimlikle devralır. Yönetim süreç ve karar geçmişini yetkisi kapsamında izler. Tür ve alan yönetimi kurumsal bilgi standardını merkezi hale getirir. Bu özelliklerin operasyon süresine etkisi için ayrıca kullanım ölçümü gerekir, bugün yüzde veya zaman tasarrufu iddiası vermiyoruz. Somut kazanım belge kaydı, dosya ve süreç bağlarının uygulamada birlikte korunmasıdır.');
 table(s,[['İhtiyaç','Yeni yapının karşılığı','Kullanıcı sonucu'],['Belgeye ulaşmak','Yetkili arama ve filtreler','Doğru kayıtla çalışma'],['Geçerli sürümü bilmek','Onaylı ve çalışma sürümü ayrımı','Sürüm bağlamı açık'],['Departmana teslim','Aynı belgeyle yönlendirme','Takip kopmaz'],['Kararı izlemek','Sürüme bağlı karar ve geçmiş','Sorumluluk görülebilir']]);
}
// 24
{
 const s=slide('Kontrollü belge yaşam döngüsü','Kapanış, yaklaşık 45 saniye. FileHub belge yönetimi dosyayı, kurumsal bilgileri, sürümleri, iş akışını ve erişim kararını aynı kayıtta bir araya getiriyor. Belge Kabul gelen içeriğin doğru sürece girmesini, Belge Merkezi ise belgenin kullanılmasını ve izlenmesini sağlıyor. Departman kullanıcısı kendi görevine odaklanabiliyor. Yönetim de süreç ve karar bağlamını kaybetmeden takip edebiliyor. Devreye alma aşamasında kurumsal kod ve alan politikaları, kullanıcı rolleri ve yayın planı kurum tarafından netleştirilecek. Sorular için örnek belge üzerinden ekranlara dönülebilir.',true);
 text(s,'Dosya, sürüm, iş akışı ve erişim\naynı belge kaydında birlikte yönetilir',72,223,1100,185,44,C.white,true);text(s,'Belge Kabul ile doğru sürece giriş\nBelge Merkezi ile kontrollü kullanım ve takip',72,488,1060,100,29,C.white);
}

await fs.mkdir(path.join(build,'renders'),{recursive:true});
await fs.mkdir(path.dirname(output),{recursive:true});
const candidate=path.join(build,'candidate.pptx');
await(await PresentationFile.exportPptx(p)).save(candidate);
const result=await finalizePresentation({workspaceDir:root,candidatePath:candidate,finalPath:output,pythonExecutable:python,integrityValidatorPath:path.join(skill,'container_tools/inspect_presentation_package_integrity.py'),layoutValidatorPath:path.join(skill,'container_tools/inspect_presentation_layout_geometry.py'),layoutArgs:['--expected-slide-size-emu','12192000,6858000','--validate-bullet-geometry','--validate-heading-fit',...[3,10,14,15,23].flatMap(n=>['--require-native-table-slide',String(n)])],fontPolicy:{basis:'design',families:[font]},requiredNativeTableOwnerSlides:[3,10,14,15,23],requiredNativeChartOwnerSlides:[],verifyArtifactToolImport:true,receiptPath:path.join(build,path.basename(output)+'.validation.json')});
const final=await PresentationFile.importPptx(await FileBlob.load(output));
for(let i=0;i<final.slides.items.length;i++){const png=await final.export({slide:final.slides.items[i],format:'png',scale:1.5});await fs.writeFile(path.join(build,'renders',`slide-${String(i+1).padStart(2,'0')}.png`),new Uint8Array(await png.arrayBuffer()));}
await fs.writeFile(path.join(build,'presentation-proto.json'),JSON.stringify(p.toProto()));
console.log(JSON.stringify({output,slides:number,font,validation:result,renders:path.join(build,'renders')}));
