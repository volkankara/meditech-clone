# Güvenlik Modeli

## Zorunlu kontroller

- TLS yalnız Nginx'te sonlandırılır; HTTP, HTTPS'e yönlendirilir ve HSTS etkinleştirilir.
- Uygulama portu loopback üzerinde dinler. PostgreSQL ve Nextcloud veritabanı internete açılmaz.
- Tüm API gövdeleri şema ile doğrulanır; tanımsız alanlar reddedilir.
- Dosya/klasör yolu, kullanıcı girdisinin path segmentlerine ayrılmasıyla oluşturulmaz. Her segment `.` / `..`, slash, backslash, NUL ve kontrol karakteri kontrolünden geçer; URL kodlama segment bazında yapılır.
- Dosya adı gösterim adıdır. Nextcloud file id/ETag ve portal UUID kaynak kimliğidir.
- Uzantı, gönderilen MIME ve magic-byte sonucu birlikte değerlendirilir. Çalıştırılabilir türler varsayılan olarak engellenir; liste ayardan yönetilir.
- Her dosya endpointi önce ortak alana erişimi, sonra açık izni, son olarak dosyanın aynı Nextcloud mount kökü altında olduğunu doğrular.
- Login ve public-link parola denemeleri IP + hesap anahtarıyla sınırlandırılır. Başarısız login artan gecikme ve geçici kilit uygular.
- Audit logları uygulama endpoint'leri ve PostgreSQL trigger'ı ile append-only'dir. Parola, cookie, Basic Authorization, token ve dosya içeriği loglanmaz.
- UI/API güvenlik başlıkları CSP, frame engeli, MIME sniffing engeli, referrer ve özellik politikalarını uygular. Kimlikli API yanıtları `no-store` taşır.
- Session cookie `HttpOnly`, `SameSite=Strict` ve production HTTPS'te `Secure` olur. Mutasyonlar opaque CSRF tokenı ve same-origin kontrolü gerektirir.

## Tehdit sınırları

Portal servisi Nextcloud servis hesabının sırrını okuyabilir; frontend okuyamaz. Nextcloud storage kullanıcısı portal Linux kullanıcısından ayrıdır. Sunucudaki başka uygulama kullanıcıları `.env`, PostgreSQL kimlik bilgileri veya Nextcloud `data` dizinini okuyamaz.

Group Folder yetkileri tek başına portal yetkilendirmesi sayılmaz. Portal veritabanı ve Nextcloud erişim katmanı birlikte uygulanır. Böylece ID değiştirme, sızmış WebDAV path'i veya gecikmiş grup senkronizasyonu tek başına erişim sağlamaz.

## Dosya doğrulama politikası

İlk sürümde `.exe`, `.com`, `.bat`, `.cmd`, `.sh`, `.php`, `.phtml`, `.jsp`, `.jspx`, `.asp`, `.aspx`, `.cgi`, `.msi`, `.dll` ve null-byte içeren adlar engellenir. CAD (`dwg`, `dxf`), arşiv (`zip`, `7z`, `rar`) ve ofis dosyaları izinlidir ancak sunucuda çalıştırılmaz ve `Content-Disposition: attachment` ile indirilir.

## Operasyonel kontrol listesi

1. Opaque oturum ve CSRF tokenları kriptografik rastgele üretilmeli; veritabanında yalnız SHA-256 hash tutulmalı.
2. Service account mümkün olan en dar Nextcloud uygulama parolasını kullanmalı.
3. Nginx `client_max_body_size` chunk boyutundan biraz büyük, tek dosya limitinden küçük olmalı.
4. PM2 env dosyası `0600`, uygulama dizinleri `0750`, storage `0700/0750` olmalı.
5. Production log seviyesi `info`; hassas header ve gövde alanları redakte edilmeli.
6. Güvenlik testleri IDOR, traversal, CSRF, login brute force, public-link expiration, quota bypass ve append-only audit senaryolarını kapsamalı.
