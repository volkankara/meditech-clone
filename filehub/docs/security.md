# Güvenlik Modeli

## Zorunlu kontroller

- TLS yalnız Nginx'te sonlandırılır; HTTP, HTTPS'e yönlendirilir ve HSTS etkinleştirilir.
- Uygulama portu loopback üzerinde dinler. PostgreSQL ve Nextcloud veritabanı internete açılmaz.
- Tüm API gövdeleri şema ile doğrulanır; tanımsız alanlar reddedilir.
- Dosya/klasör yolu, kullanıcı girdisinin path segmentlerine ayrılmasıyla oluşturulmaz. Her segment `.` / `..`, slash, backslash, NUL ve kontrol karakteri kontrolünden geçer; URL kodlama segment bazında yapılır.
- Dosya adı gösterim adıdır. Nextcloud file id/ETag ve portal UUID kaynak kimliğidir.
- Uzantı, gönderilen MIME ve magic-byte sonucu birlikte değerlendirilir. Çalıştırılabilir türler varsayılan olarak engellenir; liste ayardan yönetilir.
- Belge Merkezi yüklemeleri yalnız PDF, DOCX, TXT, CSV, PNG, JPG ve WEBP kabul eder; dosya imzası, DOCX ZIP yapısı ve makro içeriği sunucuda denetlenir, SHA-256 özeti sürüm kaydına yazılır. Production dosya sınırı en fazla 20 MiB'dir. Oluşturma ve yeni sürüm yüklemelerinde kimlik/CSRF ve API process başına en fazla iki yükleme kontrolü multipart buffering'den önce yapılır; kuyruk ve gövde alım süreleri sınırlıdır. Ayrıntılı kaynak/iptal sınırları [production runbook'tadır](production.md#dms-yükleme-kaynak-sınırları).
- Belge dosyaları ortak alanın `.belge-merkezi` sistem klasöründe tutulur; dosya gezgini bu klasörü listelemez, dosya/klasör/paylaşım rotaları bu yola dokunamaz. Belge erişimi belge kimliği + alan üyeliği ile çözülür; depolama yolları API'ye çıkmaz.
- Production metin çıkarımı/OCR ayrı sunucu worker'ında çalışır; geliştirmede aynı origin'den sunulan tarayıcı motorları da kullanılabilir. OpenAI sözleşme incelemesi ve kabul sınıflandırması bağımsız deployment bayraklarıyla varsayılan kapalıdır; yalnız anahtar veya UI ayarı tanımlamak bağlantıyı açmaz. Sözleşme metni açık özellikte kullanıcı incelemeyi başlattığında gönderilir; sınıflandırma açıkken worker kabul belgesinin metnini otomatik gönderebilir. Production kullanıcı API anahtarı kabul etmez; sunucu anahtarı gerekir. İstek başına kullanıcı anahtarı yalnız açık development/test incelemesinde, sunucu anahtarı yokken desteklenir; `apiKey` loglarda redakte edilir ve veritabanına/denetim izine yazılmaz.
- `store:false` saklanan Responses nesnesini kapatır; Zero Data Retention garantisi değildir. Sağlayıcının abuse-monitoring kayıtları içerik taşıyabilir; özel veri kontrolleri ayrı hesap/proje onayı gerektirir. Gerçek özellik açılmadan veri işleme ve saklama koşulları ayrıca kabul edilmelidir. [Resmî OpenAI veri kontrolleri](https://developers.openai.com/api/docs/guides/your-data).
- Gmail belge kabul bağımsız `DMS_GMAIL_INTAKE_ENABLED` bayrağıyla varsayılan kapalıdır. Kapalı adaptöre OAuth secret verilmez, API alım isteğini sağlayıcıya ulaşmadan reddeder ve imleci değiştirmez. Açık Gmail yalnız `gmail.readonly` kapsamı kullanır; ileti gönderilmez, değiştirilmez veya silinmez. Posta kutusu yapılandırılan adresle eşleşmezse alım reddedilir. Kabul koşulları [production runbook'tadır](production.md#opsiyonel-dış-servislerin-kapalı-profili).
- Her dosya endpointi önce ortak alana erişimi, sonra açık izni, son olarak dosyanın aynı Nextcloud mount kökü altında olduğunu doğrular.
- Login ve public-link parola denemeleri IP + hesap anahtarıyla sınırlandırılır. Başarısız login artan gecikme ve geçici kilit uygular. IP başına genel istek sınırı `RATE_LIMIT_GLOBAL_MAX` (dakikada, varsayılan 240) ve giriş denemesi sınırı `RATE_LIMIT_LOGIN_MAX` (15 dakikada, varsayılan 10) ile ayarlanır; üretimde varsayılanlar korunmalı, yalnız yerel test yığını bunları gevşetir.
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
