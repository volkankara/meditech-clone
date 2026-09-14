# Buray File Hub

Buray Demiryolu ekipleri için Nextcloud tabanlı, güvenli kurumsal dosya portalı. React portalı kullanıcı deneyimini; Fastify API kimlik doğrulama, açık izinler, audit ve entegrasyon sınırını; Nextcloud ise dosya içeriği, WebDAV, chunk upload, paylaşım, trashbin ve versioning altyapısını sağlar.

## Durum

İlk çalışan dikey dilim şunları içerir:

- Argon2id parola ve opaque HttpOnly cookie oturumu
- CSRF, rate limit, kilitleme ve yapılandırılmış hata yanıtları
- PostgreSQL/Prisma veri modeli ve ilk migration
- Private / Company Public ortak alan yetkilendirmesi
- Nextcloud Group Folders oluşturma ve kota uygulama
- WebDAV dosya listeleme, klasör oluşturma, rename ve trashbin delete
- Nextcloud Chunked Upload v2; pause/resume, exponential backoff ve IndexedDB durumu
- OCS public-link oluşturma; parola, son kullanma, upload/download seçimi
- Responsive portal, giriş, rol bazlı ortak alan detay merkezi ve yönetim ekranları
- Sahip kontrollü üyelik/izin yönetimi, alan ayarları, sahiplik devri ve denetim zaman çizelgesi
- Sistem yöneticisi kullanıcı yaşam döngüsü, güvenli parola sıfırlama ve kalıcı sistem politikaları
- Belge Merkezi: sürümlenen belgeler, SHA-256 doğrulama, tarayıcıda Türkçe/İngilizce OCR ve metin çıkarımı, dosya seçiminde içerikten otomatik belge bilgisi önerisi, içerik araması, onay iş akışı, kayıt arşivi ve JSON envanter
- Belge yetkilendirme (RBAC/ABAC): veritabanında tanımlı roller (asistan, sorumlu, uzman, müdür ve yenileri), birim bazlı rol atamaları, beş gizlilik seviyesi, belge durumuna bağlı izinler, belge türüne göre dinamik iş akışı (inceleme → kontrol → nihai onay), görev ayrılığı, vekalet, belge bazlı özel erişim, değiştirilemez onaylı sürüm ve genişletilmiş denetim izi; ayrıntılar [docs/authorization.md](docs/authorization.md)
- AI sözleşme incelemesi (OpenAI, doğrulanmış alıntılar, Word taslağı) ve belge kabul: departman alanları, kural tabanlı sınıflandırma/yönlendirme, kişisel alanlar ve Gmail ek alımı
- Ubuntu/Nginx/PM2 ve Docker Compose belgeleri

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

`npm run processors:prepare`, tarayıcıda çalışan PDF.js/Tesseract motorlarını ve Türkçe/İngilizce OCR dil verilerini `public/processors` altına kopyalar (dil verileri yalnız eksikse indirilir). Bu klasör Git'e eklenmez; her ortamda bir kez üretilmelidir.

Nextcloud ilk açıldıktan sonra Group Folders uygulamasını etkinleştirin, `fileportal-service` hesabı ve app password oluşturun, ardından `.env` içindeki Nextcloud değerlerini güncelleyin.

## Kontroller

```bash
npm run db:validate
npm run lint
npm run build:api
npm test
SYSTEM_ADMIN_TEST_PASSWORD='yerel-admin-parolası' npm run test:integration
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

Gerçek secretlar repoya eklenmez. Portalın “Arşiv oluştur” özelliği disaster-recovery backup değildir.
