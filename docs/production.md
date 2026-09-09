# Ubuntu 22.04 Production Dağıtımı

## Servis ve port planı

| Bileşen | Kullanıcı | Dinleme |
|---|---|---|
| Nginx | `www-data` | `0.0.0.0:80/443` |
| Portal API | `filehub` | `127.0.0.1:4100` |
| Portal frontend | statik / `filehub` | `127.0.0.1:4200` veya Nginx statik |
| Nextcloud PHP-FPM | `nextcloud`/`www-data` | Unix socket |
| Portal PostgreSQL | `postgres` | Unix socket / localhost |
| Nextcloud PostgreSQL | `postgres` | Unix socket / localhost |

`filehub` kullanıcısının shell erişimi deployment ihtiyacına göre sınırlanır. `/opt/filehub`, `/etc/filehub/filehub.env` ve log dizinleri bu kullanıcı/gruba aittir. Nextcloud kodu ve data dizini ayrı servis kullanıcısına aittir; `filehub` bu dizinlerde izin sahibi değildir.

## Dağıtım sırası

1. Ayrı PostgreSQL database ve rollerini oluşturun.
2. Nextcloud'u resmi tarball/container yaklaşımıyla kurun; data dizinini web root dışına taşıyın.
3. Group Folders ve gerekli çekirdek uygulamaları etkinleştirin.
4. Portal release'ini `/opt/filehub/releases/<sha>` altına alın, env dosyasını symlink ile bağlayın.
5. `npm ci`, `npm run processors:prepare` (tarayıcı OCR/PDF motorları; dil verileri için tek seferlik dış erişim veya önceden hazırlanmış `public/processors` kopyası), Prisma migrate deploy ve build çalıştırın.
6. PM2 ecosystem dosyasıyla API'yi `filehub` kullanıcısı altında başlatın.
7. Nginx konfigürasyonunu test edip reload edin.
8. `/healthz`, `/readyz`, login, 10 MiB test upload ve download smoke testlerini çalıştırın.

Rollback kod release symlink'ini önceki SHA'ya döndürür. Veritabanı migration rollback'i otomatik varsayılmaz; expand/contract migration uygulanır.

## Disk eşiği

160 GB disk için portal kullanılabilir alanı `statvfs`/Nextcloud quota bilgisi üzerinden izler. %95 dolulukta yeni upload oturumu açılmaz. Arşivler aynı diskte ikinci backup kopyası olarak tutulmaz; mümkünse stream edilerek kullanıcıya indirilir.

