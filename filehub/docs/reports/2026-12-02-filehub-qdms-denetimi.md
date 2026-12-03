# FileHub Kalite Merkezi ve QDMS kapsam denetimi

**2 Aralık 2026 · Volkan’ın kişisel dalı (`volkankara`)**

İncelenen uygulama sürümü `bae8a36c7d47f6d9c2d39208b66b67d8682da7c5`. Saatler Türkiye saatidir (UTC+3).

## Sonuç ve iş sırası

İlk iki yol haritası maddesi çalışıyor. FileHub yayımlanmış her sürüm için kişi bazında okuma teyidi tutuyor. Bağımsız açılan bir uygunsuzluk, kök neden ve aksiyonlardan etkinlik kontrolüne, gerektiğinde iadeye ve bağımsız kapanışa kadar izlenebiliyor. Kalite Merkezi’nin dört tarayıcı senaryosu geçti. Kişisel veritabanındaki iki örnek aşağıda, otomatik test sonuçlarından ayrı olarak gösteriliyor. [Kalite Merkezi kılavuzu](../document-management.md) · [Tarayıcı senaryoları](../../tests/e2e/quality.spec.ts)

**İlk işletim işi** portalın çalışan bağımlılıklarıyla birlikte yüksek ve kritik güvenlik bildirimlerini ele almak. **İlk ürün işi** iç denetim bulgusunu mevcut DÖF’e kalıcı olarak bağlamak. Bu bağlantı daha sonra müşteri şikâyeti, kalibrasyon ve tedarikçi kayıtlarında da kullanılabilir. Böylece kalite sorumlusu kapatılan işlemin hangi bulguyu giderdiğini iki yönden izleyebilir. [DÖF veri modeli](../../prisma/schema.prisma) · [DÖF işlemleri](../../server/routes/quality.ts) · [Bimser entegre yönetim sistemi](https://bimser.com/cozumler/entegre-yonetim-sistemi/)

## Kapsam ve kanıt yöntemi

- Önceki karşılaştırmadaki sekiz sırayı esas aldım. Bimser tarafında üreticinin yayımladığı QDMS ve çözüm tanımlarını kullandım. Lisanslı bir QDMS ortamı, Buray’a özel modül seçimi ve fiyatlar doğrulanmadı. Aşağıdaki kabul ölçütleri FileHub için önerilen davranışlardır. [Bimser QDMS](https://bimser.com/urunler/qdms/)
- FileHub için dalın Prisma şemasını ve geçişlerini, API işlemlerini, yetki kurallarını, arayüzü, testleri ve işletim kayıtlarını birlikte inceledim. Bir yeteneği “eksik” sayarken ilgili iş nesnesi, işlem akışı ve kullanıcı ekranını aradım. Bir belge şablonundan veya açılır listedeki bir seçenekten tam modül sonucu çıkarmadım. [Şema](../../prisma/schema.prisma) · [Kalite Merkezi](../../app/dms/quality-center.tsx) · [Belge yönetimi](../document-management.md)
- Kişisel portal ve API’ye sağlık isteği yapıldı. Kişisel PostgreSQL verileri salt okunur, tutarlı bir işlem içinde incelendi. Geçişte alınan tablo ve dosya bütünlüğü kanıtları arşivden karşılaştırıldı. Yazma içeren otomatik senaryolar geçici bir uygulama kopyası ve ayrı test veritabanlarında yürütüldü. [Makinece okunabilir kanıt özeti](2026-12-02-filehub-qdms-kanit.json)

## İSG talimatı · Sürüm 1

**BRY-2026-000001** numaralı “Örnek talimat - İSG bilgilendirmesinde katılım kontrolü” belgesinin yürürlükteki sürümü 1. Dağıtım satırları hesaba ve sürüme özel.

| Kullanıcı | Dağıtım zamanı | Okuma teyidi | Geri çekme |
|---|---|---|---|
| `volkankara` | 15:04:54 | Bekliyor | Yok |
| `volkankara.admin` | 15:54:44 | Bekliyor | Yok |

Son canlı kontrol **16:47:05 TSİ**. Teyit vermek için ilgili hesapla **Kalite Merkezi → Okuma ve gözden geçirme** üzerinden talimatı açıp **Yayımlanmış sürümü görüntüle** adımından sonra sürüm 1 için teyit düğmesini kullanabilirsin. Bildirimi görüntülemek bu kaydı oluşturmuyor. [Kişisel Kalite Merkezi](http://volkankara.localhost:3012/#kalite-merkezi) · [Teyit ekranı](../../app/dms/distribution.tsx)

## DÖF-1

“Örnek uygunsuzluk - İSG katılım formunda eksik teyit” kaydının durumu **kapalı**. Kayıttaki kapanış saati ile son etkinlik olayı aynı. Kapanışı `volkankara.admin` yaptı. Hesabın İSG alanı rolü `REVIEWER`. Vakaya bağlı tek aksiyon tamamlanmış.

| 2 Aralık 2026 | İşlem | Kullanıcı |
|---|---|---|
| 15:05:36 | Açıldı | `isg.uzman1` |
| 15:05:36 | Aksiyon planlandı | `isg.uzman1` |
| 15:05:36 | Aksiyon tamamlandı | `isg.asistan` |
| 15:05:36 | Etkinlik kontrolüne gönderildi | `isg.uzman1` |
| 16:13:23 | Etkinliği doğrulandı ve kapatıldı | `volkankara.admin` |

Kayıt **Kalite Merkezi → Uygunsuzluk ve DÖF kayıtları → Kapalı → DÖF-1** yolunda incelenebilir. Hesap adına denetim sırasında kişisel teyit veya kapanış işlemi yapılmadı. [Kişisel Kalite Merkezi](http://volkankara.localhost:3012/#kalite-merkezi) · [Kapanış kuralları](../../server/routes/quality.ts) · [Canlı kayıt özeti](2026-12-02-filehub-qdms-kanit.json)

## İlk iki modülün kapsamı

| Yol haritası | Çalışan davranış ve dayanak | Açık kalan iş |
|---|---|---|
| 1 · Kontrollü dağıtım | Yayımlanan sürüm için alıcı ve bölüm seçimi, yayında üyelik kontrolü, alıcıyı tekilleştirme, açık teyidi geri çekme ve sürüm geçmişi var. Kişi belgeyi açıp kendi teyidini verir. Basılı kopya, konum, iade ve periyodik gözden geçirme kaydedilebilir. [Dağıtım servisi](../../server/services/distribution.ts) · [API](../../server/routes/distribution.ts) · [Uçtan uca test](../../tests/e2e/quality.spec.ts) | Alıcıya özel son tarih, gecikme bildirimi ve kanıt ekranında kullanıcı adı ile saniye gösterimi. Canlı örnekte basılı kopya ve gözden geçirme kaydı yok. Bu iki akışın kanıtı test verisinden geliyor. |
| 2 · Uygunsuzluk ve DÖF | Belgeden bağımsız kayıt veya ilgili sürüme bağlama, sorumlu ve hedef tarih, kök neden, birden çok düzeltici/önleyici aksiyon, sonuç ve kanıt, iade, bağımsız onay ve olay geçmişi var. Zamanında bitmeyen iş listeleniyor. [API](../../server/routes/quality.ts) · [Liste ve kanıt erişimi](../../server/services/quality.ts) · [Arayüz](../../app/dms/quality-center.tsx) | Kaynak türü bir seçim alanı. Denetim bulgusu, şikâyet veya cihaz gibi bir iş kaydına doğrulanabilir bağlantı yok. Her kalite aksiyonu bir DÖF’e bağlı. Bağımsız toplantı kararı, periyodik aksiyon ve otomatik gecikme bildirimi ayrı işler. |
| Ortak altyapı | Belge yaşam döngüsü, sürüm yönetimi, kapsamlı alan yetkileri, denetim olayları, belge bildirimleri, firma eşlemesi ve sürümde firma bilgisi yeni modüllerde kullanılabilir. [Belge yönetimi](../document-management.md) · [Merkezî işlem kaydı politikası](../audit-log-policy.md) · [ERP firma bağlantısı](../../server/routes/erp-companies.ts) | Yeni nesnelerin erişimi, sorumlu değişikliği ve işlem geçmişi açıkça tanımlanmalı. Kalite göstergelerinin hesaplama kuralları ve yönetim gözden geçirme kararları henüz ayrı kayıtlara sahip değil. |

## İşletim, veri bütünlüğü ve teknik bulgular

### Kişisel kurulum ve geçiş kanıtı

Portal sağlık yanıtı ve API hazırlık yanıtı HTTP 200 döndü. Kişisel veritabanı PostgreSQL 18.4 üzerinde 5443 portunda. Depodaki 38 geçiş ile veritabanında başarıyla tamamlanmış 38 geçiş eşleşti. Bitmemiş, bekleyen veya depoda karşılığı olmayan geçiş bulunmadı. Kalite geçişinin SQL özeti veritabanındaki SHA-256 ile eşleşti. [Kalite geçişi](../../prisma/migrations/20261202000100_controlled_distribution_quality/migration.sql) · [Kanıt özeti](2026-12-02-filehub-qdms-kanit.json)

Geçişten önce var olan **58 tablonun 58’i**, toplam **2.011 satır** için önceki ve sonraki sayı/içerik özetleriyle eşleşti. O sırada 22 belge, 36 belge sürümü vardı. **36/36 sürümün** saklanan dosya içeriği eşleşti. Arşivin SHA-256 değeri yeniden hesaplandı ve envanterdeki değerle aynı çıktı. Bu sayılar geçiş anına aittir. Sonraki kullanıcı işlemleri canlı tabloların içeriğini doğal olarak değiştirir. [Ölçümler ve arşiv parmak izi](2026-12-02-filehub-qdms-kanit.json)

Son canlı sorguda 1 DÖF, 1 aksiyon, 1 dağıtım planı ve 2 alıcı kaydı bulundu. Kapanış durumu ile zaman damgası çelişen vaka, etkinlik kontrolünde veya kapalı olup aksiyonsuz/eksik aksiyonlu vaka ve kapanış olayı olmayan kapalı vaka sayılarının üçü de **0**. Bu örneklem yük ve uzun dönem davranışı ölçmek için yetersizdir. [Kişisel veri kontrolleri](2026-12-02-filehub-qdms-kanit.json)

### P0 · Dağıtım öncesi bağımlılık değerlendirmesi

2 Aralık’ta mevcut `package-lock.json` için npm sicilinden iki okuma yapıldı. **Tam envanter 28 paket** bildirdi (2 kritik, 12 yüksek, 13 orta, 1 düşük). **`--omit=dev` profili 11 paket** bildirdi (0 kritik, 4 yüksek, 6 orta, 1 düşük). İkinci küme birincinin içinde. Sayılar doğrudan ve geçişli bağımlılıkları içerir, tekil güvenlik duyurularının sayısı olarak kullanılmamalı. Portal başlatıcısı `vinext`, API ve worker `tsx` kullanıyor. Bunlar geliştirme bağımlılıklarında olduğu için dağıtım kararında tam envanter önem taşıyor. [Kilit dosyası](../../package-lock.json) · [Portal başlatıcısı](../../scripts/start-portal.mjs) · [Üretim kurulum yönergesi](../production.md) · [İki taramanın dökümü](2026-12-02-filehub-qdms-kanit.json)

Kritik bildirilen paketler doğrudan `react-server-dom-webpack@19.2.8` ve geçişli `cross-spawn@7.0.6`. React’in 19.2 serisindeki ilgili düzeltmesi `19.2.9` olarak yayımlanmış. Üretim profilindeki yüksek paketler `zod`, `effect`, `@prisma/config` ve `prisma`. Bunların bir kısmı aynı bağımlılık zincirinden geliyor. Ekim belgesindeki `braces` duyurusu 23 Ekim’de geri çekilmiş. Eski yedi yüksek bulguluk sayı ve o tarihteki koşullu kabul güncel bulgulara dayanak olamaz. [React güvenlik duyurusu](https://github.com/advisories/GHSA-xqc2-xf4c-x3h3) · [cross-spawn duyurusu](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) · [Geri çekilen eski duyuru](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)

**Sorumlu ve kapanış ölçütü.** Önerilen sahip portal/API bakım ekibi. Uyumlu paketleri birlikte güncelle, çalışan portal/API/worker bağımlılık ağacını çıkar, tam ve üretim profillerini yeniden tara. Bildirilen kritik/yüksek her paket için düzeltmeyi veya çalıştırılan bileşen bazında kanıtlı durumunu kaydet. SSR başlatma, giriş, belge yayımlama, kalite E2E ve worker testlerini yeni kilitle tekrarla. Taramanın ölçtüğü şey kilit dosyasındaki bağımlılık sürümleridir. [Uygulama başlangıç komutları](../../package.json) · [Üretim kabulü](../production.md)

### İlk iki süreçte izlenecek iyileştirmeler

| Öncelik ve sahip | Bulgu ve işletim etkisi | Kapanış ölçütü |
|---|---|---|
| P1 · Kalite ve yazılım | Teyit tablosu ve DÖF geçmişi kişinin görünen adını kullanıyor. Arayüz tarihi tarayıcının saat diliminde dakika hassasiyetiyle biçimliyor. Benzer adlı hesapların hangi saniyede işlem yaptığını çözmek için bu denetimde veritabanına bakıldı. [Dağıtım görünümü](../../app/dms/distribution.tsx) · [Kalite ekranı](../../app/dms/quality-center.tsx) · [Tarih biçimi](../../app/portal-ui.tsx) | Yetkili kullanıcı, aynı görünen ada sahip iki hesabı kullanıcı adıyla ayırt edebilsin. Kayıt zamanı açık bir saat dilimiyle ve saniye içerecek biçimde gösterilsin. İki farklı tarayıcı saat diliminde aynı olay anlaşılır olsun. |
| P1 · Kalite ve uygulama işletimi | İlk okuma isteği ve belge geçerlilik uyarısı var. Dağıtılan sürümün kişi bazında teyit son tarihi ve geciken DÖF için zamanlanmış uyarı/üst sorumluya bildirim bulunamadı. Sorumlu mevcut listeleri takip ediyor. [Dağıtım servisi](../../server/services/distribution.ts) · [Belge bildirimleri](../../server/dms/notifications.ts) · [Bildirim işleyicisi](../../server/services/notifications.ts) | Kurumun belirlediği sürede bekleyen örneğe tek uyarı gitsin. Yeniden çalışan görev aynı uyarıyı çoğaltmasın. Tamamlanan, geri çekilen ve kapanan kayıt için yeni uyarı üretilmesin. |
| P2 · Uygulama ekibi | DÖF listesi açık aksiyonlarıyla ve okuma listesi bekleyen atamalarla sayfalama olmadan geliyor. Durum/gecikme filtresinin bir kısmı tarayıcıda çalışıyor. Yük altında gecikme bu denetimde ölçülmedi. [DÖF sorgusu](../../server/services/quality.ts) · [Okuma sorgusu](../../server/routes/distribution.ts) · [Arayüz filtresi](../../app/dms/quality-center.tsx) | Pilot hacmini temsil eden sentetik kayıtlarla başlangıç ölçümü al. Sunucu tarafında sayfalama ve filtrelemede ilk/son sayfa arasında doğruluk, kapsam ve toplamlar korunsun. Mutabık kalınan yanıt süresi ve yük ölçümle kaydedilsin. |
| P2 · Kalite ve denetim sorumlusu | Gözden geçirme ile basılı kopya düzenleme/iade alan kayıtlarında zaman ve aktör var. Aynı işlemler bu rotada **merkezî** olay olarak ayrıca yazılmıyor. DÖF olay geçmişi ve merkezî sistem günlüğü ayrı kanıt kaynakları. [Dağıtım rotası](../../server/routes/distribution.ts) · [Denetim politikası](../audit-log-policy.md) | Kalite kanıtının alınacağı görünüm belirlenir. Sürüm, kopya etiketi, aktör, dağıtım/iade ve gözden geçirme zamanı yetki sınırlarıyla tek raporda izlenir. Yeniden gönderilen işlem, rapordaki sayımı bozmaz. |

### İşletim kanıtının sınırları

- Kişisel ortam yerel depolama benzetimi ve geliştirme amaçlı zararlı yazılım tarama ayarıyla çalışıyor. Eski üretim kabul belgesi ayrılmış sentetik klasörlerle gerçek Nextcloud ve ClamAV kontrollerinin yapıldığını kaydediyor. Bu denetimde kurumun üretim sunucusundaki Aralık sürümü veya hizmetleri için yeni doğrulama yapılmadı. [Yerel yığın](../../scripts/local-stack.mjs) · [Önceki üretim kabulü](../dms-production-readiness-audit.md)
- Canlı ERP firma sorgusunun kurum ve servis hesabıyla çalıştığına dair bu çalışma kapsamında kabul kanıtı yok. Aşağıdaki ERP testi kontrollü bir servis ile iş sözleşmesini sınar. Tedarikçi modülünün gerçek veri kabulünde yalnız yetkili okuma hesabıyla ayrı doğrulama gerekir. [ERP rota ve yapılandırma](../../server/routes/erp-companies.ts) · [ERP test düzeneği](../../scripts/run-second-delivery-tests.mjs)
- Dalın geçiş arşivinin içerik ve dosya özetleri doğrulandı. Üretim sağlayıcısının tam imajından geri dönüşün zamanı ve kullanılabilirliği önceki kapsam kararına göre test edilmedi. Üretim kapasitesi, saha mobil cihaz çeşitliliği ve erişilebilirlik denetimi için ayrıca veri yok. [Üretim ve geri dönüş kapsamı](../production.md)
- Bu karşılaştırma, Buray’da uygulanabilecek iş akışlarıyla sınırlı. Resmî uygunluk, sertifikasyon, FMEA yöntem seçimi veya QDMS’in kuruma özel lisans içeriği için kabul beyanı oluşturmaz.

## Çalıştırılan testler

Aşağıdaki koşular 2 Aralık’ta kişisel dalın uygulama sürümünden hazırlanan geçici Windows kopyasında yapıldı. Kalite, genel entegrasyon ve ERP/worker paketleri için ayrı PostgreSQL ve depolama durumu kullanıldı. Çalışma zamanı Node 26.8.2, npm 11.19.1 ve kurulu Chrome’du. [Koşu zamanları ve sonuçları](2026-12-02-filehub-qdms-kanit.json)

| Kontrol | Sonuç | Neyi sınadı |
|---|---|---|
| Kalite Merkezi tarayıcı testleri | **4/4 geçti** | Girişten ve yenilemeden sonra sekmeye dönüş, atamasız kullanıcı ekranı, revizyon dağıtımı ve bireysel teyit, basılı kopya iadesi ve gözden geçirme, DÖF planı/kanıt/iade/bağımsız kapanış, bölüm üyeliğinin yeni yayında yeniden alınması. [Dört senaryo](../../tests/e2e/quality.spec.ts) |
| Birim testleri | **168 geçti, 7 atlandı** (175 toplam) | Son koşuda başarısız veya iptal edilen test yok. Atlananlar Unix soketi, süreç grubu ve süreç kalıntısı temizleme davranışlarıyla ilgili. [Birim testleri](../../tests/unit) |
| Entegrasyon | **66 geçti, 1 atlandı** (67 toplam, 43 test dosyası) | Belge yaşam döngüsü ve erişim, taşıma ve saklama, bildirimler, veri geçişleri, görevler ve worker. POSIX sinyalleri isteyen API/worker yeniden başlatma senaryosu Windows’ta atlandı. [Entegrasyon testleri](../../tests/integration) · [Platform koşulu](../../tests/integration/document-process-restart.test.ts) |
| ERP, şablon, bildirim ve worker tarayıcı testleri | **7/7 geçti** | Sentetik ERP firmasının sürüme kaydı, Word şablonundan belge, görev ve paylaşılan görünüm, bildirim tercihleri, yükleyici tarayıcıyı kapattıktan sonra sunucuda işleme ve yönlendirme. [Koşucu](../../scripts/run-second-delivery-tests.mjs) |
| TypeScript, ESLint ve üretim derlemesi | **Üçü de geçti** | Tip denetimi, kaynak kuralları ve Vinext derlemesi başarıyla tamamlandı. [Proje komutları](../../package.json) |
| Sunucuda HTML ve derlenen portal | **2/2 HTML testi geçti**. Başlangıç testi ve Chrome etkileşimi geçti. | Geçici bir portta üretim başlatıcısı kullanıldı. Giriş sayfası HTTP yanıtı verdi ve şifre gösterme düğmesi tarayıcıda alan türünü değiştirdi. [HTML testleri](../../tests/rendered-html.test.mjs) · [Başlatıcı testi](../../tests/operations/production-startup.test.mjs) |
| npm bağımlılık denetimi | **Bulgu var** | Tam envanterde 2 kritik/12 yüksek, üretim profilinde 4 yüksek. Güncel paket ağacı ve düzeltmeler P0 maddesinde izleniyor. [Tam ve üretim profilleri](2026-12-02-filehub-qdms-kanit.json) |

**Tekrarlanan koşu.** İlk geçici kopyada Git dışında hazırlanan OCR dil ve işlemci dosyaları eksikti. Türkçe sertifika testi zaman aşımına uğradı. Kişisel dalda bulunan yedi işlemci dosyası geçici kopyaya aktarıldı ve SHA-256 ile eşleştirildi. Birim paketinin tamamı yeniden çalıştırıldı. Tablodaki 168 geçiş bu ikinci koşuya ait. [OCR testi](../../tests/unit/dms-server-extraction.test.ts) · [İlk ve son koşu](2026-12-02-filehub-qdms-kanit.json)

**Tekrar etmek için.** Kişisel veriden ayrı bir test kopyasında aynı uygulama sürümünü, kilit dosyasını ve yerel işlemci dosyalarını kullan. Veritabanı, depolama ve dinleme portlarını bu kopyaya ayır. Kalite kontrollerinin giriş noktası `scripts/run-quality-tests.mjs`, genel entegrasyonun `scripts/run-local-tests.mjs --skip-e2e`, ERP/worker kabulünün `scripts/run-second-delivery-tests.mjs` dosyasıdır. Bağımlılık sayıları tarama tarihine bağlıdır. [Kalite koşucusu](../../scripts/run-quality-tests.mjs) · [Entegrasyon koşucusu](../../scripts/run-local-tests.mjs) · [ERP/worker koşucusu](../../scripts/run-second-delivery-tests.mjs)

## Kalan ürün işleri ve kabul ölçütleri

**Öncelikler.** P0 bir sonraki dağıtım kararı için acil teknik iştir. P1 ilk geliştirme ve pilot sırasında ele alınır. P2 kullanım genişledikçe uygulanır. P3 saha kapsamına göre seçilir. Sıra 3–8 önceki yol haritasını korur. İş sahipleri bölüm önerisidir. Her satırdaki örnek yeni modülün kabul senaryosudur.

### 3 · İç denetim ve müşteri şikâyeti | P1

| İş ve önerilen sorumlu | Bağımlılık ve eksik | Kabul senaryosu |
|---|---|---|
| 3.1 · İş kaydını DÖF’e bağlama — Kalite ve yazılım ekibi | Mevcut DÖF’te kaynak türü ve isteğe bağlı belge sürümü var. Kaynak kaydın kimliği ve ters bağlantı gerekli. | Aynı bulgu için “DÖF aç” isteği tekrarlandığında aynı DÖF görünür. Her iki ekrandan yetki kapsamındaki karşı kayda gidilir. Kaynağa erişemeyen kullanıcıya başlık veya ek gösterilmez. Eski DÖF’ler bugünkü geçmişleriyle açılır. |
| 3.2 · İç denetim — Kalite ve denetçi | 3.1, alan yetkileri ve revizyonlu kanıt ekleri. Yıllık plan, kapsam, denetçi, denetim tarihi, soru listesi ve bulgu kaydı gerekli. | Denetçi yayımlı bir kontrol listesiyle denetim açar, telefondan bir bulgu ve fotoğraf ekler, sorumlu ile süre atar. Bulguya açılan DÖF’ün iadesi ve bağımsız kapanışı denetim ekranından izlenir. Denetimde kullanılan kontrol listesi sürümü sabit kalır. |
| 3.3 · Müşteri şikâyeti — Müşteri ilişkileri ve Kalite | 3.1, firma ve proje veya ürün referansı. Alım kanalı, kayıt numarası, yanıt süresi, çözüm ekibi ve müşteriye dönüş için alanlar gerekli. | İki şikâyetten biri çözümle, diğeri bağlı DÖF ile sonuçlanır. Müşteriye verilen yanıtın tarihi ve sorumlusu görünür. Süresi geçen yanıt listelenir. Sonradan eklenen yanıt ve kanıt geçmişe işlenir. |

Bugünkü “İç denetim” ve “Müşteri şikâyeti” seçimleri doğrudan bu satırlardaki kayıtları oluşturmaz. Kullanıcıların yaptığı işlemleri gösteren merkezî kayıt, denetim planı ve bulgu yaşam döngüsünden ayrı incelendi. [FileHub DÖF rotası](../../server/routes/quality.ts) · [Bimser denetim ve şikâyet kapsamı](https://bimser.com/cozumler/entegre-yonetim-sistemi/) · [Bimser düzeltici faaliyet yönetimi](https://bimser.com/cozumler/duzeltici-faaliyetler-yonetimi/)

### 4 · Cihaz ve kalibrasyon | P2

**Teknik Ofis / kalibrasyon sorumlusu.** Belge yönetimi sertifikayı ve geçerlilik tarihini tutabilir. Seri numarası, konum, zimmet/sorumlu, kalibrasyon periyodu, ölçüm ve cihazın kullanıma uygunluğu için cihaz kaydı gerekir. Belge sürümlerini ve 3.1’deki DÖF bağlantısını kullanır. **Kabul ölçütü.** Örnek bir tork anahtarı için iki kalibrasyon girilir. İki ölçümün sonucu ve ait olduğu sertifika sürümü saklanır. Bir sonraki tarih hesaplanır, geçmiş tarihli cihaz süresi geçenler listesinde görünür. Limit dışı sonuç kullanım kararına ve bağlı uygunsuzluğa kadar izlenir. [FileHub belge tarihleri ve geçerlilik](../document-management.md) · [Bimser cihaz ve kalibrasyon kapsamı](https://bimser.com/cozumler/kalite-yonetim-sistemi/)

### 5 · Tedarikçi kalitesi | P2

**Satın Alma ve Kalite, ERP bağlantısı için BT.** FileHub firma arar ve seçili bilgileri belge sürümüne kaydeder. Dönemsel değerlendirme, ölçüt ağırlıkları, karar eşikleri, onaylı liste ve bağlı uygunsuzluk geçmişi eksik. 3.1 ve ortak firma kimliği gerekir. İç denetim ve şikâyet verileri değerlendirmeyi besleyebilir. Canlı ERP sorgusu kurum ve yetkili salt okunur servis hesabına bağlıdır. **Kabul ölçütü.** Aynı tedarikçi için iki dönemi farklı ölçüt sürümleriyle değerlendir. Puanın hesabını ve onay kararını kaynak kayıtlarıyla göster. Ölçüt değişince eski puan korunur. Seçili tarihteki onaylı liste tekrar üretilebilir. [FileHub ERP rotası](../../server/routes/erp-companies.ts) · [Firma bilgisi modeli](../../server/dms/company-snapshot.ts) · [Bimser tedarikçi değerlendirmesi](https://bimser.com/cozumler/kalite-yonetim-sistemi/)

### 6 · Süreç riski, değişiklik ve mevzuat | P2

| İş ve önerilen sorumlu | Kullanılacak altyapı | Kabul senaryosu |
|---|---|---|
| 6.1 · Süreç risk envanteri — Süreç sahipleri ve Kalite | Alanlar, revizyonlu dokümanlar ve 3.1. Süreç, tehlike/risk, puanlama yöntemi, kontrol, sorumlu ve değerlendirme tarihi gerekli. | Aynı risk için önlem öncesi ve sonrası puan, yöntem sürümü ve değerlendiren kullanıcı saklanır. Etkisiz önlem yeniden açılan değerlendirmeye veya DÖF’e bağlanır. |
| 6.2 · Değişiklik talebi — Teknik Ofis ve süreç sahibi | Belge ilişkileri, dağıtım ve risk kaydı. Etkilenen süreç, ekip, belge ve eğitimler için etki değerlendirmesi gerekli. | Bir teknik değişiklik önerilir, etkileri ve onay kararı kaydedilir. Yayımlanan talimat revizyonuna ve gerekiyorsa eğitim ihtiyacına gidilir. Uygulama sonrası değerlendirme görülebilir. |
| 6.3 · Mevzuat yükümlülükleri — Hukuk ve ilgili süreç sahibi | Belge sürümü, sorumlu, gözden geçirme ve aksiyon bağlantısı. Yürürlük dönemi ve uygulama kanıtı gerekli. | Bir yükümlülük değiştiğinde önceki sürüm ve tarihçesi korunur. Sorumlu etkisini değerlendirir, kanıt veya DÖF bağlar. Tarihi geçmiş ve açık yükümlülükler süzülebilir. |

Mevcut belge revizyonları ve sözleşmeye özel risk incelemesi bu kayıtlar için girdi sağlar. Buradaki ölçütler yazılım davranışını tanımlar. [FileHub belge modeli](../../prisma/schema.prisma) · [Bimser QDMS](https://bimser.com/urunler/qdms/) · [Bimser değişiklik yönetimi örneği](https://bimser.com/blog/iso-90012026ya-gecis-mevcut-qdmsinizle-hazirlanin/) · [Bimser mevzuat takibi](https://bimser.com/cozumler/kalite-yonetim-sistemi/)

### 7 · Eğitim ve çalışan katılımı | P2

**İnsan Kaynakları, eğitim sorumlusu ve Kalite.** Eğitim planı, oturum, yoklama, kişi geçmişi ve etkinlik değerlendirmesi için ayrı kayıtlar gerekir. Bir talimat revizyonunda kimin okuma teyidi verdiği ve kimin uygulamalı eğitimi tamamladığı ayrı izlenmeli. Eğitim ihtiyacı 6.2’den ve yeni belge sürümünden doğabilir. **Kabul ölçütü.** İki çalışana aynı revizyon için eğitim ata. Biri yalnız okuma teyidi versin, diğeri eğitime katılıp değerlendirme alsın. Her kişinin okuma, katılım, sonuç ve yenileme durumu doğru listelensin.

**Çalışan önerisi ve anket.** Öneriyi inceleyen kişi, karar ve geri bildirim ile anketin hedef kitlesi ve dönemi gerekir. **Kabul ölçütü.** Kabul edilen öneriye sorumlu ve aksiyon bağlanır. Kapanan bir anketin katılım oranı yinelenen yanıtlardan arındırılarak yeniden hesaplanır. Seçilmiş görünürlük kuralı bireysel cevaplara da uygulanır. [FileHub revizyon teyidi](../../server/services/distribution.ts) · [Bimser eğitim ve çalışan katılımı](https://bimser.com/cozumler/kalite-yonetim-sistemi/)

### 8 · İSG, çevre ve FMEA | P3

| İş ve önerilen sorumlu | Önkoşul | Kabul senaryosu |
|---|---|---|
| Olay / ramak kala — İSG uzmanı | Saha konumu, olay türü, kanıt ve 3.1 | Telefonda fotoğrafla ramak kala kaydı açılır. İncelemede bulgu, sorumlu, hedef tarih ve ilişkili DÖF’e gidilir. Kişi bilgileri sadece ilgili rolün görünümüne girer. |
| İş izinleri, koruyucu donanım ve tatbikat — İSG ve saha yöneticisi | Yetkiler, kişi/taşeron ve geçerlilik tarihleri | Süresi dolan izin listelenir, donanımın çalışana teslimi ve iadesi izlenir. Bir tatbikatın katılımı, tespitleri ve sonraki aksiyonları aynı kayıttan bulunur. |
| Çevre ve atık — Çevre sorumlusu | Tesis/konum, tarih, miktar ve belge | Bir atık tesliminde miktar, birim, teslim alan ve belge sürümü saklanır. Dönem toplamından teslim kaydına ve varsa çevre uygunsuzluğuna gidilir. |
| FMEA (hata türleri ve etkileri analizi) — Tasarım, üretim ve Kalite | 6.1, kontrol yöntemi ve 3.1 | Bir proses adımı için hata türü, etki, neden, mevcut kontrol ve puanlama yöntemi kaydedilir. Önlem sonrası değerlendirme ve önceki sürüm görülebilir. Yöntem değişince eski hesap korunur. |

İSG ortak alanı bugünden doküman ve DÖF barındırıyor. Bu uzmanlık modülleri için önce Buray’da yürütülecek saha süreçleri seçilmeli. [Bimser İSG ve çevre](https://bimser.com/cozumler/is-sagligi-guvenligi-ve-cevre-yonetim-sistemi/) · [Bimser saha modülü örnekleri](https://bimser.com/blog/isg-ve-cevre-yonetiminde-dijital-donusumun-anahtari-qdms/) · [Bimser FMEA](https://bimser.com/cozumler/fmea-risk-yonetimi/)

### Modüller arası · Yönetimin gözden geçirmesi ve bağımsız aksiyonlar | P2

**Kalite yöneticisi ve süreç sahipleri.** Önce pilotun bekleyen teyit, açık DÖF ve geciken aksiyon göstergelerini hesap tanımlarıyla sabitle. 3.2 ve 3.3 veri üretince denetim kapanış süresi, şikâyet yanıt süresi ve tekrarlayan bulgular eklenebilir. Toplantı kararı, periyodik görev ve hedef/gerçekleşen değer için sorumlu ve dönem gerekir. Mevcut DÖF aksiyonu bir vakaya, mevcut belge görevi bir belgeye bağlıdır. [DÖF şeması](../../prisma/schema.prisma) · [Belge görevi](../../server/routes/document-tasks.ts) · [Bimser yönetim sistemi](https://bimser.com/cozumler/entegre-yonetim-sistemi/)

**Kabul.** Aynı dönemde bir iade edilmiş DÖF, bir geri çekilmiş okuma ataması ve bir toplantı kararıyla göstergeyi hesapla. Pay, payda ve hariç tutmalar açıklanır. Yetkili kullanıcı sayıdan kaynak kayda iner. Tekrarlanan görev her dönem için tek kez açılır. Çalışan ve hesap bazında sayım gerekiyorsa önce kişi eşleme kuralı belirlenir.

## İlk geliştirme paketinin teslim sırası

1. **Yazılım ve işletim** — Güncel bağımlılık bulgularını dağıtımdan önce değerlendir. Yeni kilitle portal, API, worker ve kalite kabulünü tekrarla. Çıktı düzeltilen paketler ile kalan risk kararlarının listesi olmalı.
2. **Kalite ve ürün ekibi** — 3.1 için pilot olarak bir iç denetim bulgusunu seç. Kayıtları açabilecek, görebilecek ve kapatabilecek rolleri mevcut alan yetkileriyle eşleştir.
3. **Yazılım ekibi** — Kaynak kaydı, kalıcı DÖF bağlantısı ve denetim ekranını 3.1–3.2’nin kabul senaryolarıyla teslim et. Eski DÖF-1 kaynak bağı olmayan kayıtların uyumluluğu için örnek olsun. İlk pilotun bekleyen teyit ve geciken aksiyon göstergelerini de doğrula.
4. **Kalite ve müşteri ilişkileri** — Aynı bağlantıyı 3.3’te kullan. Yanıt süresi, müşteri dönüş tarihi ve çözümün kanıtını örnek şikâyetle kabul et. Sonra cihaz ve tedarikçi işlerini yukarıdaki bağımlılıklarla sıraya al.

Denetimin çıktısı, çalıştığı gösterilen iki süreç, canlı İSG kayıtlarının durumu, izole test sonuçları ve her kalan modülün başlangıç/kabul ölçütleridir. **Volkan’ın kişisel okuma teyidi bir kullanıcı işlemi olarak bekliyor.** İş paketlerindeki ürün geliştirmeleri ve bağımlılık düzeltmesi sonraki teslimatlar olarak açık.
