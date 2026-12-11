# Buray Kurumsal Portal

## Birleşik Meditech ve FileHub ortamı

Güncel kurulum, kaynak karşılaştırması, veri sahipliği ve üretim ayarları [birleşim rehberindedir](docs/BIRLESIM.md). [Ekran envanteri](docs/BIRLESIM-KABUL.md) örnek verileri ve regresyon sonuçlarını içerir. [Gerçek kullanıcı kabul raporunda](docs/KULLANICI-KABUL-2026-12-11.md) olumlu ve olumsuz işlemler, kanıtlar ve yerel tekrar komutları bulunur.

```sh
npm run demo:setup
npm run demo
```

**Birleşik demo hazır** mesajından sonra [portalı](http://127.0.0.1:4360), [portal içindeki FileHub Belge Merkezi’ni](http://127.0.0.1:4360/filehub) ve [çalışan uygulamasını](http://127.0.0.1:4360/calisan/) açın. Ayrı terminalde `npm run demo:check` örnek verilerle kabul kontrollerini çalıştırır. `npm run demo:stop` birleşik ortamı kapatır.

## FileHub Kalite Merkezi

[Sistem Tanımları ve belge onayı kılavuzunda](docs/SISTEM-TANIMLARI-IS-AKISLARI.md) tasarım yetkisi vermeyi, ERP departmanlarını bağlamayı, aynı karttan birden fazla kişiye onay göndermeyi ve FileHub’da şablonsuz toplu atama yapmayı deneyebilirsiniz.

Bu dalda Buray Kurumsal Portal depo kökünde, FileHub ise `filehub/` dizininde bulunur. FileHub komutlarını bu dizinde çalıştırın. [FileHub kurulumu](filehub/README.md)

Kalite Merkezi, yayımlanmış belge sürümlerinin dağıtımını ve kişi bazında okuma teyidini izler. İç denetim bulgusundan DÖF açabilir, kaynağına dönebilir ve kapanış durumunu bulgu ekranından izleyebilirsiniz. DÖF kaydı kök nedeni, aksiyonları, kanıtları ve bağımsız etkinlik değerlendirmesini içerir. [Kalite Merkezi kullanım kılavuzu](filehub/docs/document-management.md#kalite-merkezi)

Yıllık iç denetim planında kapsam, tarih ve denetçi belirlenir. Her denetim, yayımlanmış soru listesinin seçilen sürümünü saklar. Bir sorudan açılan bulguda sorumlu, hedef tarih, kanıt fotoğrafları ve bağlantılı DÖF izlenebilir.

Müşteri şikâyetleri firma ve proje veya ürün referansıyla kaydedilir. Kalite Merkezi’nde geciken müşteri yanıtlarını, çözüm ekibini ve kanıt geçmişini izleyebilir, şikâyeti doğrudan çözebilir veya DÖF’e aktarabilirsiniz.

- [Önce ve sonra karşılaştırması (PDF)](filehub/artifacts/documents/FileHub-Kalite-Merkezi-Oncesi-Sonrasi.pdf) ve [etkileşimli sürümü (HTML)](filehub/artifacts/documents/FileHub-Kalite-Merkezi-Oncesi-Sonrasi.html)
- [İSG örnek talimatı (PDF)](filehub/artifacts/documents/ISG-Katilim-Kontrol-Talimati.pdf)
- [QDMS karşılaştırması, İSG kayıtlarının durumu ve geliştirme sırası](filehub/docs/reports/2026-12-02-filehub-qdms-denetimi.md) · [Denetim kanıtları (JSON)](filehub/docs/reports/2026-12-02-filehub-qdms-kanit.json)

## Yerel kullanım

Dalın güncel değerlendirmesinde ilk hedef, yerel pilot kanıtları, açık işler ve sıradaki mobil teslimin kabul ölçütleri bulunur. [Ürün ve mimari audit belgesi](AUDIT.md)

**Bugün çalışan temel.** Volkan Bey’in İK, doküman sürümleme ve onay portalı üzerinde kurum üyelikleri, işyeri yetkileri, ramak kala ve düzeltici faaliyet akışı var. Kalite kayıtlarını portal yönetiyor. Bimser QDMS kalite süreçleri için ürün referansımız. Web portalının sol menüsünde İSG altında **Ramak kala bildirimleri**, Kalite altında **Düzeltici faaliyetler** açılır. Telefon tarayıcısında aynı işlemlere menü düğmesinden ulaşılır.

**İlk mobil akış.** Expo çalışan uygulaması giriş, yetkili işyeri seçimi ve kişisel ramak kala kaydını yeniden açma işlemlerini kullanır. [Telefonda çalıştırma ve kabul adımları](apps/mobile/README.md)

**Vardiya tasarımı.** Örnek iş gününde saat 08.50’de SMS ve telefona anlık bildirim gönderilecek. Çalışan 09.00 vardiyasına başlarken konumu işyeri alanıyla karşılaştırılacak. Açık kalan çalışma kaydı, işyerinin kuralı etkinse 18.00’de sistem tarafından kapatılacak. İK, istisnaları inceleyip puantajı kesinleştirecek. [Vardiya tasarımı ve kabul örnekleri](MIMARI.md#vardiya-otomasyonu)

**Teknoloji kararı.** Sunucuda Docker, Express ve PostgreSQL ile devam ediyoruz. Docker sunucu yazılımının nasıl paketlenip güncellendiğini belirler. Telefonda seçim React Native + Expo ile Flutter arasındadır. Bu proje için React Native + Expo seçildi. React ve TypeScript deneyimi ile ortak veri sözleşmeleri mobilde de kullanılabilir. Flutter seçilirse mobil ekip Dart kullanır ve aynı HTTP sözleşmesini Dart modelleriyle sürdürür. Her iki seçimde de sunucu Docker üzerinde çalışır. [Mobil mimari ve yayın kararı](MIMARI.md#çalışan-mobil-uygulaması-ve-kurum-yönetimi) · [Flutter mimarisi](https://docs.flutter.dev/resources/architectural-overview)

**Geliştirme sırası.** Önce işyeri kuralları ve kabul örnekleri netleşir. Ardından yönetici portalında personel ve uzman yetkileri iki işyerinde sınanır. İlk mobil teslimde çalışan ramak kala bildirir ve kendi kaydının güncel durumunu takip eder. İzin talebi ve birleşik talep listesi sonraki mobil geliştirmedir. Pilot öncesinde açık oturumla sürüm geçişi denenir. Vardiya tesliminde plan yayımlama, iki kanallı hatırlatma, konumlu giriş, otomatik çıkış ve puantaj düzeltmesi birlikte sınanır. [Ayrıntılı pilot planı](MIMARI.md#sürüm-uyumu-ve-pilot-kabulü)

## Hangi mimariyi seçtik, neden?

**React ve Express üzerinde modüler monolit, ortak bir PostgreSQL veritabanı ve sürüm başına bir Docker uygulama imajı seçtik.** Volkan Bey’in geliştirdiği personel kartı, oturum, doküman sürümleme ve bağımsız onay akışları bu kararın başlangıç noktasıydı. Bir İSG bildirimi kalite faaliyetine dönüştüğünde aynı çalışanı, işyerini ve dokümanı kullanıyoruz. Ayrı servisler seçseydik bu kayıtların kimliklerini, yetkilerini ve sürümlerini servisler arasında da tutarlı tutmamız gerekecekti.

| Karar | Projede ne kazandırıyor? | Maliyeti ve yeniden değerlendirme koşulu |
| --- | --- | --- |
| Modülleri iş alanına göre ayırmak, birlikte yayımlamak | İSG ekibi olay değerlendirmesini, kalite ekibi faaliyetin kapanışını kendi modülünde değiştirebilir. Web arayüzü ve API aynı sürümle yayımlanır. | Bir modüldeki değişiklik tüm uygulamanın yayınını gerektirir. Örneğin raporlama yükü diğer isteklerin yanıt sürelerini bozarsa, ölçümler üzerinden ayrı süreçte çalıştırmayı değerlendiririz. |
| PostgreSQL ve ortak şema | Mevcut Drizzle şemaları ve migrasyonlar kullanılmaya devam eder. Birleşik yabancı anahtarlar, bir firmanın faaliyetini başka bir firmanın kaydına bağlamayı veritabanında engeller. | Firmalar bağlantı kapasitesini ve bakım penceresini paylaşır. Bir müşteri bağımsız yedekten dönüş veya fiziksel ayrım isterse kurum başına veritabanı seçeneğini yeniden değerlendiririz. |
| React ve Express arasında ortak TypeScript/Zod sözleşmeleri | Formun gönderdiği veri, API’nin kabul ettiği alanlar ve arayüzün beklediği yanıt aynı tanımlardan türetilebilir. | Tarayıcıda eski sürüm açık kalabilir. Sözleşme değişiklikleri geçiş boyunca eski istemcinin isteklerini de karşılamalıdır. |
| Uygulamayı Docker imajıyla, veriyi ayrı PostgreSQL birimiyle dağıtmak | İmaj değişirken oturumlar, bildirimler ve doküman sürümleri veritabanında kalır. İki uygulama sürümü aynı veri üzerinde denenebilir. | Planlı geçiş için iki uyumlu sürüm ve trafik yönlendirmesi gerekir. Tek sunucu arızasına karşı süreklilik ayrıca uygulama ve veritabanı yedekliliği gerektirir. |

Uygulama imajında Express, derlenmiş React dosyalarını ve aynı adresteki `/api` yollarını sunar. Mantıksal modül sınırları kodda, dağıtım sınırı imajda, kalıcılık sınırı PostgreSQL’dedir. [API ve veri modeli](apps/api/README.md) · [Arayüz ve gezinme](apps/web/README.md) · [Mimari plan ve geliştirme sırası](MIMARI.md)

## Pilot kapsamı

| Alan | Çalışan işlevler |
| --- | --- |
| Kurum ve işyeri | Kurum üyelikleri, işyeri açma, işyeri erişimi verme veya kaldırma, tarihli personel görevlendirmesi. Bir kullanıcı farklı kurumlarda farklı roller alabilir. |
| İnsan Kaynakları | Personel ve departman ağacı, işe giriş görevleri, izin talepleri, kara liste geçmişi, saha görevlendirmeleri, günlük puantaj ve çalışma süresinin iş merkezlerine dağıtımı. SGK ekranının veri kaynağı İK’nın kaydettiği kontrol ve belge referansıdır. |
| Dokümanlar | Dosya ve sürüm geçmişi, taslak, bağımsız onay, yayın, arşiv, çevrimiçi bağlantılar, imza ve sürüm bazında teslim/alındı onayı. Sürüm başına üst sınır 5 MiB’dir. İmza kontrolü ayrık CMS imzasını dosya içeriğiyle eşleştirir. Sertifika zinciri, iptal ve nitelikli imza değerlendirmesi bu doğrulamanın kapsamı dışındadır. |
| İSG ve Kalite | Ramak kala bildirimi, değerlendirme, düzeltici faaliyet atama, kanıt, bağımsız doğrulama ve isteğe bağlı doküman sürümü bağlantısı. |
| Çalışma Alanım | Kurum kapsamındaki özet ve kullanıcının karar verebildiği izin ve doküman kayıtlarını bir araya getiren onay merkezi. |

Kalite denetimleri ve uygunsuzluklar için sonraki adım, mevcut düzeltici faaliyet sürecini yeni bir kayıt kaynağından başlatmaktır. İSG risk değerlendirmesi, eğitim ve işyerleri arası toplu raporlama geliştirme planındadır.

## Yerel demo

Node.js 22.13 veya üzeri ve npm ile depo kökünde çalıştırın. Windows PowerShell’de gerekirse `npm` yerine `npm.cmd` kullanın.

```sh
npm ci
npm --prefix filehub ci
npm --prefix filehub run processors:prepare
npm run local
```

[Yerel portalı açın](http://127.0.0.1:4310). **Örnek çalışma alanı → Örnek alana gir** ile rol seçilir. İlk açılışta PostgreSQL 17 başlatılır ve örnek veriler yüklenir. Yeni örnek alanda 24 personel, 6 birim ve 8 doküman bulunur. **Saha İşletmesi** işyerinde İK hesabı İSG değerlendirmesi yapabilir, doküman sorumlusu hesabı kalite doğrulaması yapabilir. Bu atamalar demo verisidir. Gerçek hesapların işyeri yetkilerini kurum yöneticisi verir.

`PORTAL_DATA_DIR` demo veri dizinini, `PORT` HTTP portunu (varsayılan 4310), `PORTAL_PG_PORT` yerel PostgreSQL portunu (55438) belirler. Sonraki açılışlar aynı dizindeki kayıtları kullanır. `npm run dev` Vite geliştirme sunucusunu açar. `npm run local:stop` o veri dizinine ait portalı ve PostgreSQL sürecini kapatır.

## Docker Compose ile kurulum

Docker Engine ve Compose gerekir. Yerel HTTP kurulumu için depo kökündeki `.env` dosyasında aşağıdaki değerleri tanımlayın. Parola yer tutucusunu rastgele, URL içinde kullanılabilir bir parolayla değiştirin. `PORTAL_HTTP_PORT` değiştirilirse `PUBLIC_ORIGIN` de tarayıcının açacağı adresle eşleşmelidir.

```dotenv
PORTAL_DB_PASSWORD=<uzun-rastgele-hex-parola>
PUBLIC_ORIGIN=http://127.0.0.1:4310
NODE_ENV=development
```

```sh
docker compose up --build -d
docker compose ps -a
```

Önce `db` bağlantıya hazır olur. `migrate` şema değişikliklerini bir kez uygular ve sıfır çıkış koduyla tamamlanır. Ardından `portal` başlar. `GET /api/health` veritabanına sorgu gönderir. Uygulama ve migrasyon aynı imajı kullanır. PostgreSQL verileri `portal-data` adlı birimde saklanır. [Compose servisleri](compose.yaml) · [İmaj derlemesi](Dockerfile)

**İlk yönetici hesabı.** Kabuğun ortamında `PORTAL_EMAIL`, `PORTAL_NAME`, `PORTAL_ROLE=admin` ve en az 12 karakterlik `PORTAL_PASSWORD` tanımlayın. Aşağıdaki komut bu değişkenleri kullanıcı oluşturma işlemine aktarır.

```sh
docker compose exec -e PORTAL_EMAIL -e PORTAL_NAME -e PORTAL_ROLE -e PORTAL_PASSWORD portal node dist/api/manage.js user
```

Windows PowerShell’de hesap değişkenleri aşağıdaki gibi tanımlanabilir. Parola ekrana yazdırılmadan alınır. Hesap oluşturma komutu tamamlanınca `Remove-Item Env:PORTAL_PASSWORD` ile oturum ortamından kaldırılabilir.

```powershell
$env:PORTAL_EMAIL = Read-Host 'Yönetici e-postası'
$env:PORTAL_NAME = Read-Host 'Ad soyad'
$env:PORTAL_ROLE = 'admin'
$portalPassword = Read-Host 'Yönetici parolası' -AsSecureString
$env:PORTAL_PASSWORD = [System.Net.NetworkCredential]::new('', $portalPassword).Password
```

Diğer kurum rolleri `hr`, `editor` ve `member` değerlerini alır. Belirli bir kurum veya personel kartı için aynı komuta ilgili `-e PORTAL_ORGANIZATION_ID` ve `-e PORTAL_EMPLOYEE_ID` seçeneklerini ekleyin. Kurum verilmezse hesap ilk kurumda açılır. Yeni bir firma için `PORTAL_EMAIL` ile yönetici olacak mevcut hesabı, `PORTAL_ORGANIZATION_NAME` ile kurum adını ve `PORTAL_WORKPLACE_NAME` ile ilk işyerini belirtin.

```sh
docker compose exec -e PORTAL_EMAIL -e PORTAL_ORGANIZATION_NAME -e PORTAL_WORKPLACE_NAME portal node dist/api/manage.js organization
```

### Harici PostgreSQL ile çalıştırma

[Örnek ortam dosyasını](.env.example) temel alarak `DATABASE_URL` ve `PUBLIC_ORIGIN` değerlerini ayarlayın. İlk migrasyonu uygulayan hesabın tabloları ve `buray_portal_scoped` rolünü oluşturabilmesi gerekir. Üretim modunda HTTPS trafiğini uygulamaya ileten bir ters vekil gerekir. Derlenmiş sunucu varsayılan olarak geri döngü adresinde dinler.

```sh
npm ci
npm --prefix filehub ci
npm --prefix filehub run processors:prepare
npm run build
npm run db:migrate
npm run user:create
npm start
```

İlk hesap için `user:create` öncesinde yukarıdaki dört hesap değişkenini tanımlayın. Mevcut tek kurumlu kurulumdan geçiliyorsa önceki kayıtların hangi kuruma ve yetki kapsamına taşındığı [API rehberinde](apps/api/README.md) açıklanır.

## Doğrulama ve sürüm geçişi

| Kontrol | Kabul ölçütü |
| --- | --- |
| `npm run typecheck` | API, arayüz, ortak sözleşmeler ve testler strict TypeScript denetiminden geçer. |
| `npm test` | Geçici gerçek PostgreSQL üzerinde HTTP iş akışları çalışır. Eski kayıtların ilk kuruma taşınması, iki kurumun aynı sicili kullanabilmesi, kurumlar arası dosya erişimi, işyeri yetkileri, eşzamanlı bildirim ve bağımsız kapanış sınanır. |
| `node scripts/rehearse-release.mjs buray-portal:pilot buray-portal:candidate` | Eski sürüm bildirimi kaydeder, HTTP yanıtı kesilir. Yeni sürüm aynı oturum ve işlem kimliğiyle aynı kaydı döndürür. Trafik geri alındığında önceki sürümde de tek kayıt okunur. |

Prova komutu, bildirim akışını destekleyen **iki farklı yerel imaj** bekler. Etiketler örnektir. Betik ayrı bir Compose projesi, geçici veritabanı ve test yönlendiricisi kurar. Standart Compose dosyasında tek uygulama servisi vardır. Canlıya geçerken trafik yönlendirme, eski tarayıcı dosyalarının geçiş boyunca sunulması, kapasite ve yedekten geri yükleme hedef ortamda ayrıca doğrulanır. [HTTP testleri](tests/workflows.test.ts) · [Sürüm provası](scripts/rehearse-release.mjs)
