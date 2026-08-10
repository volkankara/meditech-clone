# Yerel Geliştirme

## Gereksinimler

- Node.js 22+
- Docker Engine + Compose v2
- En az 8 GB boş disk

## Başlangıç

1. `.env.example` dosyasını `.env` olarak kopyalayın ve yalnız yerel değerleri girin.
2. `docker compose up -d postgres nextcloud-db nextcloud` çalıştırın.
3. Nextcloud ilk kurulumu tamamlandıktan sonra Group Folders uygulamasını etkinleştirin ve `fileportal-service` hesabı/app password oluşturun.
4. `npm install`, `npm run db:migrate`, `npm run dev:api` ve `npm run dev` komutlarını çalıştırın.

Repository gerçek secret içermez. Geliştirme verisi üretimden kopyalanmamalıdır. Büyük upload testleri fixture üretip gerçekten WebDAV chunk yolundan gitmelidir.

