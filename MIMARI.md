# Portal mimarisi ve geliştirme sırası

## Uygulanan pilot kapsamı

Kurum üyeliği, işyeri erişimi ve tarihli personel görevlendirmeleri eklendi. Mevcut İK ve doküman sorguları kurum kapsamında çalışıyor. İSG bildirimi, uzman değerlendirmesi, düzeltici faaliyet ataması, kanıt ve bağımsız kapanış portalda kullanılabiliyor. Tarihsel doküman bağlantısı yayımlanmış sürüme yapılıyor. Docker ve PostgreSQL üzerinde kesintili yanıt, yeniden gönderim ve sürüm geri dönüşü için tekrarlanabilir prova mevcut. Kurulum ve prova adımları [README](README.md) içinde.

Aşağıdaki planda kalite denetimi, uygunsuzluk, risk değerlendirmesi, eğitim ve işyerleri toplam raporu sonraki aşamalardır.

## Ürün ve kurulum

İlk müşteri tek kurum ve birden fazla işyerinden oluşuyor. İleride aynı portalı kullanan her bağımsız firma ayrı bir kurum olacak. İSG ve kalite kayıtlarının asıl kaynağı portal olacak. Bimser QDMS kalite süreçleri için ürün referansı.

Önerilen yapı mevcut React arayüzü, Express API ve PostgreSQL üzerinde modüler bir monolit. İK, Dokümanlar, İSG ve Kalite kendi iş kurallarını ve kayıtlarını yönetir. Çalışma Alanım, kullanıcının görebildiği işleri bu modüllerden toplar. İşlemi sonuçlandırma ve yetki kontrolü ilgili modülde kalır. Docker uygulama sürümünü paketler. İş modülleri aynı sürümde yayımlanır.

## Kurum, işyeri ve erişim

| Kavram | Karar |
| --- | --- |
| Kurum | Bir firmanın veri ve yönetim sınırıdır. İlk sürümden itibaren ortak PostgreSQL içinde her kuruma ait kaydın kurumu doğrudan ya da zorunlu üst kaydı üzerinden belirlenir. |
| İşyeri | Tek kuruma bağlı fiziksel çalışma yeridir. Olay ve denetim gerçekleştiği işyerini taşır. Personelin sonradan başka yere atanması olay geçmişini değiştirmez. |
| Departman | Kurumun organizasyon ağacıdır. Bir departman birden fazla işyerine hizmet verebilir. Çalışanın işyeri görevlendirmeleri başlangıç ve bitiş tarihleriyle ayrıca tutulur. |
| Hesap ve üyelik | Giriş hesabı ortak kimliktir. Personel bağlantısı, görev ve yetkiler kurum üyeliğine bağlanır. Aynı kişi bir kurumda kalite yöneticisi, diğerinde yalnızca çalışan olabilir. |
| Erişim | API her istekte kurum üyeliğini, izin verilen işyerlerini, yapılacak işlemi ve mevcut kayıt kısıtlarını birlikte denetler. Kurum yöneticisinin yetkisi kendi kurumuyla sınırlıdır. Genel dokümanlar kendi kurumunda paylaşılır. Departman ve kısıtlı erişim kuralları uygulanmaya devam eder. |

Kurum ve işyeri seçimi istekle açıkça taşınır. Böylece iki tarayıcı sekmesinin farklı işyerlerinde açık olması yanlış yere kayıt yazılmasına yol açmaz. Sunucu seçimi kullanıcının üyeliğiyle doğrular. Aynı kuruma ait olması gereken kayıtlar arasında bileşik yabancı anahtar kullanılır. Personel sicili ve departman adı gibi iş anahtarlarının benzersizliği kurum kapsamında uygulanır. Arama, sayaç, onay kuyruğu ve dosya indirme aynı kurum kapsamını kullanır. Gelecekte eklenecek dışa aktarma işlemlerinde de aynı kapsam uygulanmalıdır. Arayüzün veri önbelleği de kurum ve işyeri seçimine göre ayrılır.

## Mevcut verinin geçişi

1. Kurum, işyeri ve üyelik tablolarını ekle. Mevcut kurulumu ilk kurumla ilişkilendir. Aktif ve pasif personeli, hesapları, dokümanları ve işlem geçmişini kapsa.
2. Mevcut rollerden ilk kurumun üyeliklerini üret. Personel ve işyeri eşlemesini kurumun doğruladığı listeden yap. İşyeri bilgisi eksik olan geçmiş kayıtları kurum kapsamında, eşleme bekliyor olarak tut. Yeni saha bildiriminde işyerini zorunlu kıl.
3. Geçişte iki uygulama sürümünün de ürettiği kayıtların kurum bağlantısını koru. Geri doldurma sonrası kayıt sayılarını, ilişkileri ve mevcut izinleri karşılaştır. Sonra zorunlu alanları ve kurum bazlı benzersizlikleri devreye al.
4. İkinci firmayı açmadan önce liste, detay, güncelleme, dosya ve onay işlemlerinde kurum sınırını doğrula. Aynı sicilli iki çalışanı farklı kurumlarda kaydetmeyi, iki işyerinden yalnızca birine yetkili uzmanı ve birden fazla kuruma üye hesabı test et. Eski sürüme dönüş penceresi kapandıktan sonra eski alanları kaldır.

## Geliştirme sırası

| Sıra | Teslim | Tamamlanma ölçütü |
| --- | --- | --- |
| 1 | Kurum ve işyeri temeli. Önce mevcut İK, Dokümanlar ve onay merkezini bu modele geçir. Aynı aşamada test ortamında sürüm geçişini kur. | İzin ve doküman onayı önceki iş kurallarıyla çalışır. Yetkisiz işyerinin kaydı ve sayaçları görünmez. İki deneme kurumu birbirinin verisine erişemez. |
| 2 | İlk İSG akışı. Çalışan bir işyerinde ramak kala bildirir. İSG uzmanı kaydı inceler, kararı ve gerekçesini işler. | Bildirim, seçilen işyerinin yetkili uzmanına ulaşır. Olayın yeri, karar ve işlem geçmişi izlenebilir. |
| 3 | İlk kalite akışı. İSG uzmanı olaydan düzeltici faaliyet açar. Kalite modülü sorumlu, termin, kanıt, etkinlik kontrolü ve kapanışı yönetir. | İSG ekranından aynı faaliyetin durumu izlenir. Tekrarlanan gönderim ikinci faaliyet yaratmaz. Yetkili doğrulayıcının kararı ve varsa ilgili yayımlanmış talimat sürümü kayda bağlanır. |
| 4 | Kalite denetimi ve uygunsuzluk. Denetim planı, bulgu ve uygunsuzluktan aynı düzeltici faaliyet sürecini başlat. | Bir faaliyet hem kaynak bulguya hem kullanılan doküman sürümüne kadar izlenebilir. Açık ve geciken işler yetkili işyerleri bazında raporlanır. |
| 5 | İSG kapsamını genişlet. Saha risk değerlendirmesi ve eğitim takibini aynı personel, işyeri ve doküman kayıtlarıyla kur. | Pilot kurumun önceliğine göre modüller ayrı ayrı devreye alınabilir. Muayene eklenecekse klinik verilere özgü erişim kapsamı önce tasarlanır. |

## Gezinme düzeni

Volkan Bey'in kurduğu rol bazlı görünürlük, ortak onay merkezi, doküman sürümleri ve bağımsız onay kuralı yeni arayüzde korunacak işlevlerdir. Masaüstünde sık kullanılan çalışma alanı sayfaları ve iş modülleri sol menüde yer alır. Çalışanlar ve İzinler doğrudan açılır. İSG, Kalite, İnsan Kaynakları ve Dokümanlar başlıkları alt işlemlerini aynı sütunda gösterir. Sayfa, alt işlem seçildiğinde açılır. Hesap menüsü sol alanda, uygulama seçici üst çubuktadır. Mobilde sol menü bir düğmeyle açılır.

İşyeri seçici İSG, Kalite ve işyeri yönetimi sayfalarının üst kısmında görünür. Birden fazla kurum üyeliği olan kullanıcı ayrıca kurumunu seçer. Planlanan “Tüm yetkili işyerleri” görünümü izleme ve raporlama için kullanılacak. Saha kaydı açarken somut bir işyeri seçilir ve kaydetmeden önce adı formda görünür. Planlanan rol bazlı ana sayfada çalışan kendi görevlerini, İSG uzmanı inceleme bekleyen olayları ve kalite sorumlusu geciken faaliyetleri görecek. İlk tasarım prototipi bildirim açma, sorumlu atama ve kapanışı doğrulama görevleri üzerinden değerlendirilir.

## Çalışan mobil uygulaması ve kurum yönetimi

### Ürün ve dağıtım kararı

Hedef, iOS ve Android’e kurulabilen bir çalışan uygulaması ile tarayıcıdan kullanılan kurum yönetici portalıdır. Mobil istemci için React Native, Expo ve TypeScript seçildi. Ekip React bilgisini ve mevcut veri sözleşmelerini kullanabilir. Telefonun gezinme düzeni, erişilebilir dokunma alanları ve bildirimden açılan ekranları mobil istemcide geliştirilir. Maliyeti, iki platformda gerçek cihaz testi ve web yayınından bağımsız bir mobil sürüm takvimidir.

| Katman | Bugün | Mobil için önerilen sorumluluk |
| --- | --- | --- |
| Çalışan uygulaması | [Expo çalışan uygulaması](apps/mobile/README.md) ile giriş, işyeri seçimi, kişisel ramak kala gönderimi ve yeniden açılış | Mobil izin talepleri ve cihaz oturumu yönetimi |
| Kurum yönetimi | `apps/web` içinde işyeri oluşturma, personel görevlendirme, işyeri üyeliği ve işlem ekranları | İki işyerini aynı ekranda yönetme, uzmanların görev alanını görme, ileride vardiya yayımlama ve puantaj farklarını inceleme |
| Ortak uygulama | `apps/api` içinde Express modülleri ve PostgreSQL, `packages/contracts` içinde TypeScript/Zod | Her iki istemci için aynı kayıt, yetki kararı ve durum geçişi. Kullanıcının kendi işlerini bir araya getiren okuma uçları gerektiğinde ilgili modüllerin verisinden üretilir. |

Docker imajı Express ve web portalını dağıtır. Telefon uygulaması bağımsız imzalanır ve pilot cihazlara ayrı paket olarak dağıtılır. İlk müşteri ve sonraki firmalar aynı mobil paketi kullanır. Kurum seçimi oturumdaki üyeliklerden gelir. Kurum yöneticisinin yetkisi kendi firmasının sınırında kalır.

### İşmatik ekranlarından mobil gezinmeye

| Ekran | Çalışanın yanıtını aradığı soru | Teslim sırası |
| --- | --- | --- |
| Ana sayfa | Bugün ne yapmam gerekiyor? Seçili kurum ve işyeri görünür. İlk akış ramak kala bildirimi ve Bildirimlerim listesini sunar. İzin talebi ve birleşik Taleplerim ekranı sonraki teslimdir. | Pilot. Vardiya yayımlanmaya başladığında bugünkü vardiya ve sıradaki eylem en üste gelir. |
| İşlemler ve Taleplerim | Hangi işlemi başlatabilirim, gönderdiğim iş ne aşamada? İzin ve İSG kendi formlarını açar. Taleplerim’de her satır türü, tarihi, iş durumunu ve yetkili detay bağlantısını taşır. | Pilot. Kişisel liste, yönetici rolü de olan çalışanda bile kendi kayıtlarını getirir. |
| Vardiyalar | Hangi işyerinde, ne zaman çalışacağım? Günlük kart, aylık takvim ve geçmiş vardiya aynı plan kaydına bağlanır. | İkinci teslim. Açık vardiya ve eksik çıkış yazıyla belirtilir. |
| Bildirimler | Bana hangi karar veya değişiklik iletildi? İzin kararı, görevlendirme ve vardiya değişikliği ilgili kayda açılır. | Önce uygulama içi kutu, ardından izin veren cihazlara anlık bildirim. |
| Hesabım | Hangi kurumdayım, hangi cihazla giriş yaptım? Profil, kurum seçimi, bildirim tercihi ve çıkış burada yer alır. | Pilot için hesap ve çıkış. Cihaz yönetimi oturum altyapısıyla birlikte eklenir. |

İlk kurulumda alt çubuk Ana sayfa, İşlemler ve Hesabım sayfalarını açar. Vardiyalar ve Bildirimler kullanılabilir oldukları sürümde çubuğa katılır. Turkuaz eylem rengi, açık yüzeyler ve metinli durum etiketleri iki arayüzün görsel ilişkisini kurar. Ekran okuyucuda seçili sekme, kartın işyeri ve vardiya durumu okunmalıdır. Kalan izin gününü göstermek için hak ediş, devir ve onaylı kullanım hesabı gerekir. Avans, fazla mesai ve devriye kendi süreç sahipleri ve kayıt kaynakları belirlendiğinde ayrıca planlanır.

### İşyeri, mobil oturum ve bağlantı kesintisi

- Tarayıcı HttpOnly çerez kullanır. İlk mobil akış SecureStore’da saklanan, sunucuda özeti tutulan sekiz saatlik bir cihaz oturumu kullanır. Dönüşümlü yenileme sonraki aşamanın tasarımıdır. Kısa ömürlü erişim anahtarı bellekte, dönüşümlü yenileme anahtarı işletim sisteminin korumalı deposunda tutulur. İki istemci sunucuda aynı kullanıcı ve kurum üyeliği çözümlemesine bağlanır. Oturum yenileme, çıkış, kayıp cihaz ve kullanıcı pasife alma gerçek cihazda sınanır. [Mevcut oturum kodu](apps/api/src/shared/auth/service.ts) · [Expo SecureStore](https://docs.expo.dev/versions/latest/sdk/securestore/)
- İşyeri yetkisi istek sırasında doğrulanır. Kişisel listeler, sayaçlar, bildirimden açılan bağlantılar ve belgeler de ilgili kaydın erişim kurallarını uygular. Kurum değişince önceki kurumun listeleri bellekten kaldırılır. Taslak yalnızca oluşturulduğu hesap, kurum ve işyerinde açılır.
- İlk çevrimdışı kullanım ramak kala taslağıdır. Gönderimden önce açıklama, işyeri ve sabit işlem kimliği cihazda korumalı olarak saklanır. Yanıt alınamazsa ekranda gönderim teyidinin beklendiği görünür. Başarıda sunucunun verdiği kayıt numarası açılır. Yanıt kaybında aynı içerik ve işlem kimliğiyle tekrar gönderilir. Yetki kaldırıldıysa otomatik deneme durur. Farklı hesapta bekleyen işlem gönderilemez. Sunucu gönderimi onaylayınca taslak silinir. Açıkça oturumu kapatan çalışanın erişim anahtarı silinir. Teyit bekleyen taslak aynı hesap, kurum ve işyerine bağlı kalır. İzin talebi ilk pilotta çevrimiçi gönderilir. Bildirimdeki tekrar güvencesini izin akışına genişletmek ayrı bir geliştirmedir. [İSG yazma ve tekrar kuralları](apps/api/src/modules/safety/routes.ts)
- Anlık bildirim aşamasında iş kararı ve gönderilecek olay aynı veritabanı işleminde yazılır. Arka plan görevi teslimi tekrar deneyebilir. Uygulama içi kutu alıcı ve olay kimliğiyle tekrarları ayıklar. Kilit ekranında genel bir mesaj görünür. Çalışan bildirime dokunduğunda uygulama ayrıntıyı kendi oturumuyla API’den ister. Gönderi sağlayıcısına iletilecek veri ve saklama süresi bu aşamanın tasarımında belirlenir. [Expo bildirim desteği](https://docs.expo.dev/versions/latest/sdk/notifications/)

### Vardiya ile puantajın ilişkisi

**Planlanan vardiya**, çalışan, işyeri, saat dilimi, başlangıç, bitiş ve yayın sürümünü taşır. **Gerçekleşen çalışma** giriş ve çıkış olaylarından oluşur. **Puantaj** bugün İK’nın çalışan ve gün bazında tuttuğu kesinleşen süre ve iş merkezlerine dağılımdır. Yönetici planda bir saati değiştirdiğinde çalışanın daha önce yaptığı giriş kendi saatiyle korunur. Onaylı sürelerin mevcut puantaja nasıl aktarılacağı ikinci teslimin iş kuralıdır.

Örneğin 22.00–06.00 vardiyasında çıkış ertesi gün aynı vardiyaya bağlanır. Çift dokunma ikinci giriş üretmemeli, eksik çıkış incelemeye düşmeli ve yöneticinin düzeltmesi gerekçesiyle izlenebilmelidir. Farklı işyerlerinde aynı saate çakışan planlar yayımdan önce görünmelidir. İlk denemede giriş ve çıkış sunucu teyidi gerektirir. Çevrimdışı zaman beyanı ayrı bir geliştirmedir. Konumlu giriş ve plan bitişinde otomatik çıkış için aşağıdaki vardiya kuralı önerilir. [Mevcut puantaj sözleşmesi](packages/contracts/src/hr-registers.ts)

### Vardiya otomasyonu

Bu bölüm vardiya tesliminin tasarımıdır. Bugünkü günlük puantaj ile çalışan uygulamasında toplanacak giriş ve çıkış olaylarının nasıl ilişkilendirileceğini tarif eder.

| İstanbul saati | Çalışanın deneyimi | Sunucunun sorumluluğu |
| --- | --- | --- |
| Önceki gün | Yayımlanan 09.00–18.00 Merkez vardiyasını görür. | Vardiyayı kurum, işyeri, çalışan, saat dilimi ve plan sürümüyle kaydeder. İşyeri kuralına göre hatırlatma zamanı ve kapanış işini hesaplar. |
| 08.50 | “09.00 vardiyanız başlamak üzere.” mesajı hem SMS hem anlık bildirim kanalıyla gönderime çıkar. | Doğrulanmış numara ve etkin cihaz için iki ayrı teslim kaydı oluşturur. Bir kanalın hatası diğer başarılı gönderiyi tekrarlatmaz. İzin kapalı veya numara eksikse kanalın durumu görünür. Teslim zamanı sağlayıcı ve cihaz bağlantısına bağlıdır. |
| Çalışan girişe dokunduğunda | Uygulama seçili işyerini gösterir ve o işlem için konum izni ister. | Üyeliği, vardiyayı ve açık çalışma kaydını doğrular. Konumun yaşı ve doğruluk payıyla birlikte işyeri alanına uygunluğunu kontrol eder. 09.07’de doğrulanan giriş 09.07 olarak kaydedilir. |
| 18.00 | Çalışan erken çıkış yaptıysa kendi çıkışını görür. Açık kayıt varsa “Vardiya bitiminde sistem kapattı” ibaresini görür. | Güncel vardiyanın otomatik kapanış kuralı etkinse açık kaydı tek işlemde kapatır. Plan bitişini, işlemin yürütülme zamanını ve kaynağını ayrı tutar. Girişsiz vardiyaya çalışma süresi üretmez. |
| Sonrasında | Çalışan örneğin 18.35’e kadar görevde kaldığını bildirip düzeltme isteyebilir. | Yetkili İK görevlisi gerekçe ve fiilî saatleri inceler. Orijinal olay, karar veren ve düzeltilen süre izlenebilir. Puantaja onaylı süre geçer. |

**Konum kararı.** Pilot için cihazdan yalnızca çalışanın giriş eylemi sırasında güncel konum alınması önerilir. API işyerinin kayıtlı merkezi ve yarıçapına göre içeride, dışarıda veya belirsiz sonucu üretir. Sınırda kalan veya eski ölçümde tekrar ölçüm sunulur. İzin reddinde ya da sahada ölçüm alınamadığında çalışan İK’ya gerekçeli doğrulama isteği bırakabilir. İşlem kaydında vardiya, işyeri, zaman, doğrulama sonucu ve kullanılan kural sürümü tutulur. Ham koordinat yalnızca hesaplamada kullanılır, istek günlüklerine yazılmaz. Otomatik kapanış telefon konumu gerektirmez. Gerçek çalışan pilotundan önce konum ve telefon numarasının amacı, erişimi, saklama süresi ve çalışan bilgilendirmesi kurumla netleştirilir. [Expo konum desteği](https://docs.expo.dev/versions/latest/sdk/location/)

**Zamanlanmış işler.** Önerilen tasarımda Express vardiyayı yayımlarken yapılacak işleri aynı PostgreSQL işlemi içinde yazar. Aynı Docker imajından ayrı bir arka plan süreci zamanı gelen işleri alır. Telefon kapalıyken veya sunucu sürümü değişirken görevler veritabanında kalır. Gönderim öncesinde güncel atama, plan sürümü ve iptal durumu tekrar denetlenir. Gecikmiş bir hatırlatma vardiya başladıktan sonra atlanır. Kapanış işi kesintiden sonra çalışırsa plan bitişi ile gerçek yürütme zamanı geçmişte ayrı görünür.

**Tekrar ve yarış koşulları.** Hatırlatma için kurum, vardiya sürümü, alıcı, olay ve kanal birlikte benzersizdir. Çalışan çıkışı ile otomatik kapanış aynı açık kaydı koşullu günceller. İlk kapanıştan sonra ikinci kapanış üretilmez. SMS veya push sağlayıcısı yanıt vermeden bağlantı koparsa dış teslim belirsiz kalabilir. Sağlayıcı destekliyorsa aynı işlem anahtarı veya teslim sorgusu kullanılır. Belirsiz gönderimler yöneticinin inceleme listesinde görünür. SMS sağlayıcısı ve ücretlendirmesi pilot bütçesiyle birlikte seçilecektir.

**Kabul örnekleri.** Saatler denetlenebilir test saatiyle ve işyerinin saat diliminde sınanır.

- 09.00 vardiyası için 08.50’de bir SMS ve bir push işi hazır olur. SMS başarısızsa yalnızca o kanal yeniden denenir.
- Yönetici 08.40’ta vardiyayı 10.00’a alırsa eski 08.50 işi atlanır ve yeni hatırlatma 09.50’de çıkar. İptal edilen vardiyaya ait bekleyen işler kapatılır.
- Başka kuruma veya yetkisiz işyerine ait vardiya bağlantısı bilgi göstermez. Çift dokunma tek giriş üretir. Konum belirsizken ekranda inceleme durumu görünür.
- Telefon kapalıyken açık vardiya 18.00 kuralıyla kapanır. Önceden elle kapatılan vardiyada ikinci çıkış oluşmaz. Onaylı vardiya uzatmasında güncel bitiş saati uygulanır. Gece vardiyası ertesi gün doğru tarihte kapanır.

**İncelenen ürünler.** İşmatik vardiya planlama ve konum doğrulamalı mobil giriş-çıkışı birlikte sunuyor. Connecteam plan bitiminde otomatik çıkışı işyeri için ayarlanabilen bir kural olarak belgeliyor. When I Work vardiya öncesi hatırlatma süresi ve mobil uyarı tercihlerini tanımlıyor. Buray pilotunda her vardiya için iki ayrı kanalı aynı anda planlamak bizim ürün gereksinimimizdir. [İşmatik](https://www.ismatik.com/) · [Connecteam vardiya sonu ayarı](https://help.connecteam.com/en/articles/4331813-time-clock-limitations) · [When I Work bildirim tercihleri](https://help.wheniwork.com/articles/setting-your-alert-preferences/)

### Sürüm uyumu ve pilot kabulü

Telefonlarda eski sürüm haftalarca çalışabilir. Yeni API alanları önce isteğe bağlı eklenir. Eski istemcinin zorunlu alanları korunur. Yeni yetenek, hem sunucu hem mobil sürüm desteklediğinde açılır. Önceki mobil paket yeni API ile, yeni paket de geri dönülebilen API sürümüyle sınanır. Yerel cihaz özelliği değiştiğinde yeni mobil paket yayımlanır. Uyumlu JavaScript güncellemeleri kullanılacaksa yerel çalışma zamanı sürümüyle eşleştirilir. [Expo çalışma zamanı uyumu](https://docs.expo.dev/eas-update/runtime-versions/)

| Sıra | Pilot senaryosu | Gözlenebilir kabul sonucu |
| --- | --- | --- |
| 1. Kurum yönetimi | Yönetici Merkez ve Saha’yı tanımlar. Personeli görevlendirir ve uzmanı yalnızca Merkez’e yetkilendirir. | Uzman Merkez kaydını açar. Saha kaydının doğrudan bağlantısı bilgi göstermez. Erişim kaldırıldığında açık oturumdaki bir sonraki istek de reddedilir. |
| 2. İlk mobil sürüm | Çalışan iOS ve Android’de oturum açar, yetkili işyerinde ramak kala bildirir ve uygulamayı yeniden açınca bildirimini güncel durumuyla görür. | İSG uzmanı aynı bildirimi webde değerlendirir. Gerektiğinde düzeltici faaliyet açılır. Bağımsız yetkili kapanışı doğrular. Çalışanın ekranında kendisine açık durum güncellenir. |
| 3. Pilot öncesi geçiş | Açık mobil oturumdan bildirim gönderilirken eski ve yeni sunucu arasında trafik aktarılır. Yazma sonrası yanıt kaybı, uygulamanın kapanıp yeniden açılması ve sunucuda geri dönüş denenir. | Aynı işlem kimliği tek veritabanı kaydına karşılık gelir. Kullanıcı kaydı aynı kimlikle yeniden açar. Tarayıcı provası ayrıca çalıştırılır. [Mevcut sunucu provası](scripts/rehearse-release.mjs) |
| 4. Vardiya pilotu | Yönetici gece vardiyası yayımlar. Çalışan vardiyayı görür, giriş ve çıkış yapar. İK eksik kayıtları inceler. | Tek vardiyada iki güne taşan süre doğru hesaplanır. Çift gönderim tek olay üretir. Onaylı puantajın hangi vardiya ve düzeltmelerden geldiği görülebilir. |

## Güncelleme ve büyüme

Uygulama imajı ve PostgreSQL ayrı yaşam döngülerine sahip olur. Bir yayın sırasında önce eski sürümle uyumlu şema değişikliği uygulanır. Yeni uygulama konteyneri aynı kalıcı veritabanına bağlanır. Hazırlık kontrolü ve temel iş akışı doğrulaması geçince trafik yeni sürüme alınır. Önceki sürüm devam eden istekleri bitirir. Açık sekmeler için eski arayüz dosyaları ve API uyumluluğu geçiş boyunca korunur. Geri dönüş aynı veritabanı üzerinde önceki uygulama sürümüne trafik aktarılarak denenir.

Pilot öncesi bir kullanıcı oturumu açıkken sürüm geçişi ve geri dönüş provası yapılır. Gönderilen bildirimin tek kez kaydedildiği ve sonrasında açılabildiği doğrulanır. Beklenen eşzamanlı kullanıcı sayısı ve belge yüküyle kapasite ölçülür. Tek sunucunun arızasına karşı süreklilik isteniyorsa uygulama, trafik yönlendirme ve veritabanı ayrı arıza noktaları olarak yedeklenir. Yedekten geri yükleme ayrıca denenir.
