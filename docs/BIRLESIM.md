# Meditech ve FileHub birleşimi

## Bu teslimde hangi kod kullanıldı?

11 Aralık 2026 tarihli yerel entegrasyon dalı `codex/filehub-meditech-birlesim` adını taşır.

| Kaynak | Kullanılan revizyon | Karar |
|---|---|---|
| [meditech-clone](https://github.com/volkankara/meditech-clone) | Uzak `main` üzerinde `874b4c8`, yerel `main` üzerinde `84a76e3` | Uzak sürümü ve üzerindeki yayımlanmamış yerel değişikliği birlikte koruduk. |
| [file-hub-buray](https://github.com/brfkorucu/file-hub-buray) | Uzak `volkankara` üzerinde `c8113d9` | Uzak depoda `volkan-kara` adıyla dal bulunmadı. Güncel dalın geçmişi birleşim commit’inin ikinci ebeveynidir. |

Meditech zaten bir FileHub kopyası ve bu kopyaya eklenen kalite modülleri içeriyordu. Eski FileHub kaynağı `fa220a6` ile güncel dalın son ortak atası `5c43fc6` idi. Bu ortak atadan gelen 63 dosyalık fark, depo köküne ikinci uygulama kopyası eklenmeden `filehub/` altında birleştirildi. Doküman kaydı, bağımlılık tanımları, kilit dosyası, geliştirme rehberi ve yerel test çalıştırıcısı iki tarafta da değişmişti. Sürüm oluşturma, kota, PDF envanteri, denetim fotoğrafının kayda bağlanması ve kişisel kalite modülleri birlikte korundu. Eski yerel işlemlerin ve dağıtım belgelerinin tarihli kabul sonuçları ilgili sürüme aittir.

## Veri sahipliği

| İş | Kayıtların sahibi | Entegrasyon sınırı |
|---|---|---|
| Kurum, çalışan, üyelik, işyeri, izin, puantaj ve tevzi | Meditech API ve Drizzle | Kurum ve hesap UUID’leri FileHub kimliğini tanımlar. Personel satırları kopyalanmaz. |
| Özlük evrakı, teslim, arşiv, CMS imza | Meditech belgeleri | Çalışana, teslimata ve imza kanıtına ait geçmiş korunur. |
| Kontrollü doküman, sürüm, dağıtım, saklama, ortak alan ve dosya | FileHub API, Prisma ve Nextcloud | Dosya ve sürüm üzerinde tek yazıcı FileHub’dır. Portal doğrudan FileHub tablolarına yazmaz. |
| Ramak kala ve işyerine bağlı düzeltici faaliyet | Meditech İSG ve çalışan uygulaması | Çalışan bildiriminden işyeri faaliyet kaydına kadar aynı kayıt kullanılır. |
| İç denetim, bulgu, kurumsal DÖF, şikâyet, kalibrasyon, tedarikçi | FileHub Kalite Merkezi | Denetim sorusu, bulgu, DÖF ve kanıt kendi kimlikleriyle birbirine bağlıdır. |
| Mobil ve web çalışan ekranı | `apps/mobile` | Aynı React Native/Expo bileşenleri ve API kullanılır. Tarayıcı oturumu bellekte, yerel mobil oturum SecureStore’da tutulur. |

İki belgeler modülünde veya iki düzeltici faaliyet modülünde aynı başlık bulunması kayıtların eşdeğer olduğunu göstermez. Sahiplik, onay ve saklama kuralları farklıdır. Mevcut üretim kayıtları otomatik olarak taşınmaz, eşlenmez veya silinmez. Bir kurum kendi geçmişini taşımak isterse kaynak kimliği, içerik özeti, sürüm ve onay zinciri üzerinden ayrı bir mutabakat gerekir.

Yinelenen yerel parola dosyası işlemleri tek yardımcıya alındı. Sunum ve kullanıcı rehberi üç özdeş PNG’yi aynı kaynaktan okur. İki uygulama aynı yerel PostgreSQL 17 kümesini kullanır. FileHub’ın ayrı veritabanı ve kısıtlı veritabanı kullanıcısı vardır. İki uygulama üretimde de ayrı yayımlanabilir.

## Yerelde açma

Depo kökünde Node 24 LTS ve npm ile çalışın. Windows’ta Chrome veya Edge kullanılabilir. Linux’ta ilk tarayıcı testi öncesi `npm exec --prefix filehub -- playwright install --with-deps chromium` çalıştırın. İlk kurulum paket ve Türkçe/İngilizce OCR verisi indirmek için internet ister.

```sh
npm run demo:setup
npm run demo
```

Konsolda **Birleşik demo hazır** yazdığında aşağıdaki adresler kullanılabilir. İlk komutu bağımlılık kilitleri değiştiğinde tekrarlayın. Başlatma komutu terminali açık tutar.

| Adres | İlk işlem |
|---|---|
| [Meditech portalı](http://127.0.0.1:4360) | **Örnek alana gir** ile yönetici olarak başlayın. Farklı rol seçerek personel ve onay kapsamını karşılaştırın. |
| [Portal içindeki Belge Merkezi](http://127.0.0.1:4360/filehub) | **Dokümanlar → FileHub · Doküman ve kalite merkezi** ile açılır. Mor sekmelerden [Kalite Merkezi](http://127.0.0.1:4360/filehub/kalite), ortak alanlar ve belge kabulüne geçebilirsiniz. Portal menüsü, adresi ve oturumu korunur. |
| [Bağımsız FileHub](http://localhost:3060) | Ayrı kurulum ve uyumluluk testleri için doğrudan giriş desteklenir. Portal menüsü bu adrese yönlendirmez. |
| [Çalışan uygulaması](http://127.0.0.1:4360/calisan/) | `member@ornek.invalid` hesabıyla giriş yapın. Bildirim ayrıntısını açın veya yeni bir ramak kala bildirimine başlayın. |

Örnek yönetici, İK, editör ve çalışan hesapları sırasıyla `admin`, `hr`, `editor` ve `member` adlarını ve `@ornek.invalid` alanını kullanır. FileHub karşılıkları `demo.admin`, `demo.hr`, `demo.editor`, `demo.member` şeklindedir. Bu dört kurgusal hesabın ortak **demo parolası** ilk açılışta rastgele üretilir. Yalnız o bilgisayardaki `.local/birlesik-demo/demo-password.txt` dosyasında bulunur. Anahtarları, bu dosyayı ve `.local/` içeriğini paylaşmayın. Mevcut kişisel çalışma ortamları veya canlı veritabanı kullanılmaz.

Başka terminalden `npm run demo:check` ekran ve erişim kabulünü, `npm run demo:inventory` salt okunur kayıt sayımını çalıştırır. Ekran sonuçları ve hata anına ait görüntüler `.local/birlesik-demo/kabul/` altındadır. `npm run demo:stop` ilgili ortamı kapatır. Yeniden açılışta kullanıcı değişiklikleri korunur ve örnek kayıtlar yeniden çoğaltılmaz. Ayrı bir ilk kurulum denemesi için başlatma, kontrol ve durdurma komutlarına aynı `MEDITECH_DEMO_PROFILE` değerini verin. Örneğin `temiz-kabul` profili ayrı bir dizin kullanır. Varsayılan portlarda önce açık profili kapatın.

API, FileHub web, dosya servisi ve PostgreSQL yalnız loopback üzerinde çalışır. Portal varsayılan olarak 4360, FileHub 3060, FileHub API 4160, dosya servisi 8160 ve PostgreSQL 55460 portunu kullanır. Başka bir süreç bu portları kullanıyorsa `DEMO_PORTAL_PORT`, `DEMO_FILEHUB_PORT`, `DEMO_API_PORT`, `DEMO_STORAGE_PORT` ve `DEMO_PORTAL_PG_PORT` ilgili portu değiştirir. Aynı ayarları kontrol komutlarına da verin. Android cihaz testi için [mobil rehberdeki](../apps/mobile/README.md) erişim yöntemini ve bu profilin portal portunu kullanın. Üretim mobil paketi herkese açık HTTPS portal adresini gerektirir.

## Örnek kayıtlarla izlenebilecek yollar

| Ekran | Denenecek kayıt veya işlem |
|---|---|
| Meditech İK ve organizasyon | Çalışan kartı, bağlı birim, bekleyen izin, işe giriş, görevlendirme, SGK kontrolü ve kara liste örneği |
| Puantaj ve tevzi | Son 14 gündeki vardiya, yıllık izin, hastalık, devamsızlık ve tatil kayıtları ile çalışılan günlerin 480 dakikalık iş dağılımı |
| Meditech belgeleri | Personel izin prosedürünün teslimatı, arşiv ve örnek CMS imzasının doğrulama bilgisi |
| İşyeri, İSG ve çalışan uygulaması | Aynı çalışanın geçiş işaretlemesi bildirimi, işyeri ve düzeltici faaliyeti |
| FileHub Belge Merkezi ve kabul | Yayımlanmış **Hat ölçüm ve kalibrasyon kaydı**, bağlı **Vardiya kontrol formu**, yorum, görev, teknik incelemede ve onayda bekleyen iki belge, şablondan üretilmiş teslim yazısı ve yönlendirilecek **İncelenecek saha yazısı** |
| Şablon, dağıtım ve saklama | İndirilebilir DOCX şablonu, dağıtım alıcıları, numaralı basılı kopya ve iki onay gerektiren yıllık politika |
| Ortak alanlar | **Kalite** alanındaki `Vardiya-notu.txt`, üyeler, süreli paylaşım, etkinlikler ve arşiv işi |
| Kalite Merkezi | Alan seçimlerinde **Kalite** ile yıllık iç denetim, soru bazında bulgu ve DÖF, gecikmiş müşteri şikâyeti, cihaz kalibrasyonu ve tedarikçi puanı |
| Yönetim | Birime ve role atanmış hesaplar, süreli okuma vekâleti, etkinlik kayıtları ve sistem durumu |

Bazı ekranlar kullanıcının rolüne, seçtiği alana, işlem durumuna veya tarihe göre boş sonuç gösterir. Örneğin bir çalışanın yetkisi dışındaki denetimler ve tamamlanmış bir kalibrasyona ait gecikme kuyruğu görünmeyebilir. Bu durumları örnek doldurmak için yetki kuralları gevşetilmedi.

## Portalda FileHub

Belge ve kalite ekranlarının React bileşenleri `filehub/app` altında paylaşılır. Portal bunları FileHub açıldığında yükler. Alt bölümlerin yolları yenileme, yer imi ve tarayıcının geri ve ileri düğmelerini destekler. Mor renkler yalnızca modül içeriğini etkiler.

Tarayıcı istekleri `/api/filehub` üzerinden aynı adrese gider. Portal etkin kurum üyeliğini denetler, FileHub kimliğini sunucular arasında doğrular ve her yazma isteğinde CSRF doğrulaması yapar. FileHub kendi alan, dosya ve onay yetkilerini uygulamayı sürdürür. Dosyalar akış olarak iletilir. `FILEHUB_API_URL` portal sunucusunun erişebildiği servis kök adresidir. Tanımlanmazsa `FILEHUB_PUBLIC_URL` kullanılır.

Yerel demo, Node süreçlerini ve PostgreSQL'i doğrudan başlatır. Depo kökündeki Compose portal ve PostgreSQL'i, FileHub Compose ise PostgreSQL ve Nextcloud hizmetlerini tanımlar. Portal imajı ortak arayüzü ve belge işleme dosyalarını içerir. Bu ön yüz değişikliği tablo şemalarını veya dağıtım topolojisini değiştirmez.

Ekran görüntülerinde portal menüsünü ve modülün yerleşimini inceleyebilirsiniz. [Belge Merkezi](kullanici-kabulu/2026-12-11/filehub-portal-belgeler.png) · [Kalite Merkezi](kullanici-kabulu/2026-12-11/filehub-portal-kalite.png) · [Telefon görünümü](kullanici-kabulu/2026-12-11/filehub-portal-telefon.png). [Ekran kontrolleri ve kullanıcı senaryolarının sonuçları](kullanici-kabulu/2026-12-11/filehub-portal-kabul.json) ayrı test profilindeki tarayıcı çalıştırmasından alınmıştır.

## Üretim bağlantısı ve kabul sınırı

1. Her uygulamanın kendi şema geçişini yedek üzerinde deneyin. Meditech için `npm run build` ve `npm run db:migrate`, FileHub için `npm --prefix filehub run db:generate` ve kontrollü teslim penceresinde `npm --prefix filehub run db:deploy` kullanılır. Veritabanları ve FileHub dosya deposunun tutarlı geri dönüşünü prova edin.
2. Portalda `FILEHUB_PUBLIC_URL`, pozitif Meditech kurum numarası `FILEHUB_ORGANIZATION_ID` ve güçlü rastgele `FILEHUB_SSO_SECRET` birlikte tanımlanır. FileHub’da `PUBLIC_APP_URL` kendi HTTPS kök adresi, `ERP_AUTH_ENABLED=true`, `ERP_API_URL` Meditech’in HTTPS `/api` adresi, `ERP_SSO_SECRET` aynı anahtar ve `MEDITECH_PORTAL_URL` portalın HTTPS `/filehub` adresidir. Parolaları ve imza anahtarlarını sürüm kontrolüne koymayın.
3. Oturum açmış Meditech kullanıcısının `GET /api/integrations/filehub` yanıtındaki `profile.sub` ve `profile.tenantId` değerleri yetkili operatörce doğrulanır. Var olan etkin FileHub hesabının UUID’siyle aşağıdaki komut çalıştırılır. Dördüncü argüman talep veya değişiklik kaydıdır. E-posta üzerinden otomatik eşleme yapılmaz. Geçiş eski FileHub oturumlarını ve açık parola sıfırlama kodlarını iptal eder, rol ve birim yetkilerini korur. Aynı eşleme yeniden doğrulanabilir, farklı bir kimlikle üzerine yazılamaz.

   ```sh
   npm --prefix filehub run meditech:bind -- FILEHUB_KULLANICI_UUID MEDITECH_SUB_UUID MEDITECH_KURUM_UUID "Talep numarası ve gerekçe"
   ```

4. Lansman yalnız etkin üyelik ve yapılandırılmış tek kurum için geçerlidir. İmzalı bilet 45 saniyeliktir ve bir kez kullanılır. Portal menüsünden açılan FileHub, her istekte etkin portal oturumunu gerektirir. Portaldan çıkış bu erişimi de keser. Bağımsız FileHub’a ayrıca giriş yapıldıysa onun oturumu ayrı kapatılır. Meditech bu bağlantıda parolayı doğrular. Çok faktörlü doğrulama (MFA) ve Meditech’ten açık FileHub oturumlarını anlık topluca iptal etme bu sürümde yoktur. Kurum politikası MFA gerektiriyorsa canlıya geçişten önce onaylı kimlik sağlayıcısı ve MFA akışı ayrıca doğrulanmalıdır. İşten ayrılan bir kullanıcı için iki sistemin açık oturumlarını iptal edin. Her FileHub örneği tek Meditech kurumu ve bir kimlik sağlayıcısı için yapılandırılır. FileHub hâlihazırda başka ERP kullanıyorsa sağlayıcıyı değiştirmeden önce hesap eşlemelerini ve firma araması bağımlılığını değerlendirin. Meditech uç noktası harici ERP firma rehberini sunmaz. Bu bağlantıda `ERP_COMPANY_LOOKUP_ENABLED=false` kalmalıdır.
5. Gerçek Nextcloud yetkilerini, ClamAV taramasını, kalıcı işçiyi, ters vekil/TLS ve güvenli çerezleri [FileHub üretim rehberiyle](../filehub/docs/production.md) doğrulayın. Kurumun onay vermesi gereken mevcut [ayrıcalıklı erişim ve etkinlik kaydı istisnaları](../filehub/docs/architecture.md) korunmuştur. E-imza örneği kendinden imzalı test sertifikası kullanır. SGK kaydı bir simülasyondur. Harici Gmail, yapay zekâ ve canlı kurum servisi çağrılmaz. Operasyon sahibinin geri yükleme, izleme, gerçek cihaz ve kurum kabulü tamamlanmadan yerel test sonucunu canlıya geçiş onayı saymayın.

Sürümün ölçülen sonuçları ve kapsamı [kabul raporundadır](BIRLESIM-KABUL.md).
