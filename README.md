# Dosya Merkezi

Teknik ofis ekipleri için Nextcloud tabanlı, güvenli ortak dosya portalı. React portalı kullanıcı deneyimini; Fastify API kimlik doğrulama, açık izinler, audit ve entegrasyon sınırını; Nextcloud ise dosya içeriği, WebDAV, chunk upload, paylaşım, trashbin ve versioning altyapısını sağlar.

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
- Responsive portal, giriş, ortak alan ve dosya ekranları
- Ubuntu/Nginx/PM2 ve Docker Compose belgeleri

## Hızlı başlangıç

```bash
cp .env.example .env
docker compose up -d postgres nextcloud-db nextcloud
npm install
npm run db:deploy
npm run admin:create -- bugra "Buğra Korucu" "guvenli-bir-parola"
npm run dev:api
npm run dev
```

Nextcloud ilk açıldıktan sonra Group Folders uygulamasını etkinleştirin, `fileportal-service` hesabı ve app password oluşturun, ardından `.env` içindeki Nextcloud değerlerini güncelleyin.

## Kontroller

```bash
npm run db:validate
npm run lint
npm run build:api
npm test
```

## Belgeler

- [Mimari](docs/architecture.md)
- [Nextcloud entegrasyonu](docs/nextcloud.md)
- [Güvenlik modeli](docs/security.md)
- [Yerel geliştirme](docs/development.md)
- [Ubuntu production](docs/production.md)
- [Nginx](docs/nginx.md)
- [Arşiv ve veri koruma](docs/backup-and-archive.md)

Gerçek secretlar repoya eklenmez. Portalın “Arşiv oluştur” özelliği disaster-recovery backup değildir.

