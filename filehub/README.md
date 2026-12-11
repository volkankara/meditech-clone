# Buray File Hub

Meditech deposunda bu bileşeni birlikte çalıştırmak için [birleşim ve örnek veri rehberini](../docs/BIRLESIM.md) açın. Bağımsız FileHub kurulumu aşağıda açıklanmıştır.

Buray Demiryolu ekipleri için Nextcloud tabanlı, güvenli kurumsal dosya portalı. React portalı kullanıcı deneyimini; Fastify API kimlik doğrulama, açık izinler, audit ve entegrasyon sınırını; Nextcloud ise dosya içeriği, WebDAV, chunk upload, paylaşım, trashbin ve versioning altyapısını sağlar.

## Durum

Mevcut dosya portalı ve yerelde geliştirilen belge yönetimi şunları içerir. Nihai yayın kararı, [DMS kabul denetimindeki](docs/dms-production-readiness-audit.md) kanıtlar ve gerçek sunucu kabul kontrolleriyle verilir:

- Argon2id parola ve opaque HttpOnly cookie oturumu
- CSRF, rate limit, kilitleme ve yapılandırılmış hata yanıtları
- PostgreSQL/Prisma veri modeli ve sıralı, geriye uyumlu migration'lar
- Private / Company Public ortak alan yetkilendirmesi
- Nextcloud Group Folders oluşturma ve kota uygulama
- WebDAV dosya listeleme, klasör oluşturma, rename ve trashbin delete
- Nextcloud Chunked Upload v2; pause/resume, exponential backoff ve IndexedDB durumu
- OCS public-link oluşturma; parola, son kullanma, upload/download seçimi
- Responsive portal, giriş, rol bazlı ortak alan detay merkezi ve yönetim ekranları
- Sahip kontrollü üyelik/izin yönetimi, alan ayarları, sahiplik devri ve denetim zaman çizelgesi
- Sistem yöneticisi kullanıcı yaşam döngüsü, güvenli parola sıfırlama ve kalıcı sistem politikaları
- Belge Merkezi: yönetilebilir belge türleri ve dinamik alanlar, ana kod–alt kod, belge ilişkileri, SHA-256 doğrulama, sürüm/revizyon geçmişi, metin çıkarımı, yetkili içerik araması, onay iş akışı, kayıt arşivi ve okunabilir PDF belge envanteri
- Türe özel ortak alan görünürlüğü/zorunluluğu, ayrı dış evrak numarası ve kurum bilgisi; sürümlenen DOCX şablon kütüphanesi, alan eşleştirme, numara tüketmeyen önizleme ve mevcut kayıt/onay akışına bağlı şablondan belge oluşturma. Kullanım ve migration bilgisi [Belge Merkezi belgesindedir](docs/document-management.md).
- ERP firma/müşteri/tedarikçi seçimi ve sürümde korunan firma bilgileri; kişi ve departmanlara ALL/ANY çoklu görev atama; kişisel/ortak filtre tabanlı sanal klasörler; yükleme formunda güvenli sunucu taraması sonrası otomatik bilgi önerileri. ERP dizini ayrı sunucu ayarı ve salt okunur hesap gerektirir.
- Sunucu işleme kuyruğu: kalıcı işler, süre sınırı, lease/yeniden deneme, karantina ve zararlı yazılım taraması; Türkçe/İngilizce OCR. Tarayıcıda işleme yalnız geliştirme profili içindir; production temizliği güvenilir sunucu taramasıyla doğrulanır
- Belge yetkilendirme (RBAC/ABAC): veritabanında tanımlı roller (asistan, sorumlu, uzman, müdür ve yenileri), birim bazlı rol atamaları, beş gizlilik seviyesi, belge durumuna bağlı izinler, belge türüne göre dinamik iş akışı (inceleme → kontrol → nihai onay), görev ayrılığı, vekalet, belge bazlı özel erişim, değiştirilemez onaylı sürüm ve genişletilmiş denetim izi; ayrıntılar [docs/authorization.md](docs/authorization.md)
- Belge Kabul: tür/dinamik alanlarla yükleme, departman alanları, kural tabanlı sınıflandırma, kullanıcı kontrolü ve yetkili yönlendirme; kişisel alanlar
- İsteğe bağlı AI sözleşme incelemesi, AI sınıflandırma ve Gmail ek alımı. Her biri ayrı yapılandırma ve etkinleştirme gerektirir; anahtar tanımlamak tek başına servisi açmaz. Production'da tarayıcıdan AI anahtarı kabul edilmez
- Belge türü bazlı, sürümlenen saklama politikaları ve yetkili kuru çalışma. Kurumca onaylanmış süreler tanımlanmadan uygunluk kararı verilmez; fiziksel imha kapalıdır
- Ubuntu/Nginx/PM2 ve Docker Compose belgeleri
- Kalite Merkezi üzerinden revizyon bazlı doküman dağıtımı ve okuma teyidi, periyodik gözden geçirme, basılı kopya takibi, uygunsuzluk bildirimi ve kanıtlı DÖF kapanışı. [Kullanım ve roller](docs/document-management.md#kalite-merkezi)

## Hızlı başlangıç

```bash
cp .env.example .env
docker compose up -d postgres nextcloud-db nextcloud
npm install
npm run processors:prepare
npm run db:deploy
npm run admin:create -- bugra "Buğra Korucu" "guvenli-bir-parola"
npm run seed:local
npm run dev:api
npm run dev
```

`npm run processors:prepare`, PDF.js/Tesseract varlıklarını ve Türkçe/İngilizce OCR dil verilerini `public/processors` altına hazırlar (dil verileri yalnız eksikse indirilir). Bu klasör Git'e eklenmez. Sunucu OCR işçisi de yerel dil verilerini kullanır; `DMS_OCR_LANGUAGE_PATH` ve tarayıcıdan bağımsız erişim production kurulumunda doğrulanmalıdır.

Production işleme için `DMS_SERVER_PROCESSING_ENABLED=true`, güvenilir ClamAV bağlantısı ve ayrı `npm run start:dms-worker` prosesi gerekir. Ayrıntılı güvenli yapılandırma [production kurulumundadır](docs/production.md); development scanner kanıtı production'da kabul edilmez.

Nextcloud ilk açıldıktan sonra Group Folders uygulamasını etkinleştirin, `fileportal-service` hesabı ve app password oluşturun, ardından `.env` içindeki Nextcloud değerlerini güncelleyin.

## Kontroller

```bash
npm run db:validate
npm run lint
npm run build:api
npm test
SYSTEM_ADMIN_TEST_PASSWORD='yerel-admin-parolası' npm run test:integration
npm run check:local
```

Docker veya gerçek Nextcloud olmadan tam doğrulama için `npm run test:local` (gömülü PostgreSQL + Nextcloud test çifti üzerinde entegrasyon ve Playwright uçtan uca testleri) ve geliştirme için `npm run stack:local` kullanılabilir; ayrıntılar [yerel geliştirme](docs/development.md) belgesindedir.

`npm run seed:local` 10 çalışan personasını ve 8 ortak alanı idempotent biçimde hazırlar. Üretilen parolalar yalnız `.local/test-persona-credentials.json` dosyasında `0600` izniyle tutulur; `.local/` Git tarafından yok sayılır. Bu komut production ortamında çalışmayı reddeder.

`npm run seed:departments` sistem yöneticisine ait departman alanlarının her birine müdür, sorumlu, iki uzman ve asistan ünvanlı beş test kullanıcısı bağlar; parolalar `.local/department-user-credentials.json` dosyasındadır. Ayrıntılar [yerel geliştirme](docs/development.md) belgesindedir.

## Belgeler

- [Mimari](docs/architecture.md)
- [Belge Merkezi (akıllı belge yönetimi)](docs/document-management.md)
- [Nextcloud entegrasyonu](docs/nextcloud.md)
- [Güvenlik modeli](docs/security.md)
- [Yerel geliştirme](docs/development.md)
- [Ubuntu production](docs/production.md)
- [Nginx](docs/nginx.md)
- [Arşiv ve veri koruma](docs/backup-and-archive.md)
- [Yerel operasyon ve kurtarma runbook'u](docs/local-operations-runbook.md)
- [Denetim izi saklama politikası](docs/audit-log-policy.md)
- [Production readiness audit](docs/production-readiness-audit.md)
- [Belge Merkezi / Belge Kabul production kabul denetimi](docs/dms-production-readiness-audit.md)

Gerçek secretlar repoya eklenmez. Portalın “Arşiv oluştur” özelliği disaster-recovery backup değildir.
