# Gerçek Nextcloud ve ClamAV servis kabulü

6 Ekim 2026 00:56 Europe/Istanbul tarihinde, kullanıcı tarafından yetkilendirilmiş ayrılmış sentetik test klasörlerinde gerçek Nextcloud ve ClamAV servis kabulü geçti. Test Linux x64 üzerinde Node v22.23.2 ile çalıştı; Nextcloud sürümü 34.0.2 olarak yeniden doğrulandı. Canlı uygulama kodu, environment dosyası, kullanıcı belgeleri ve uygulama veritabanı değişmedi; deploy, migration ve servis restart yapılmadı.

## Doğrulanan davranışlar

| Kontrol | Sonuç |
|---|---|
| ClamAV Unix socket INSTREAM | Küçük temiz dosya ve 20 MiB temiz içerik kabul edildi. |
| EICAR test imzası | Zararlı test içeriği reddedildi; imza yalnız bellekte kullanıldı, depolamaya yazılmadı. |
| Erişilemeyen scanner | Ayrı olmayan socket yolu ile kabul kapandı; TCP fallback yapılmadı. Çalışan scanner durdurulmadı. |
| Group Folder dosya akışı | Sentetik dosya yüklendi, sınırlandırılmış listelemede bulundu, indirildi ve SHA-256/boyutu eşleşti. Süslü parantezli dosya adı desteklendi. |
| Taşıma | Aynı mount içindeki gerçek MOVE sonrası eski konum 404, yeni konum aynı SHA-256 verdi. Alanlar arası MOVE bu koşunun kapsamı değildir. |
| ZIP koşullu yazım | Yeni ZIP `If-None-Match: *` ile oluşturuldu; aynı konuma tekrar yazım 412 ile reddedildi. |
| ZIP sürüm kanıtı | Boyut ve güçlü ETag doğrulandı; eşleşen ETag ile indirme aynı SHA-256 verdi. |
| Eski ETag ile erişim | Yanlış `If-Match` ile GET ve DELETE 412 verdi; dosya korunmaya devam etti. Doğru ETag ile DELETE sonrası 404 doğrulandı. |
| Temizlik | Dosya baytları ve DAV ETag doğrulanmadan silinmedi. Klasörler yalnız taze boşluk kontrolünden sonra kaldırıldı; bilinmeyen içerikte temizlik durur. |

HTTP GET, metin için WebDAV PROPFIND'den farklı bir negotiated representation ETag döndürebilir. Grup temizliğinde doğrulanmış DAV ETag tırnaklarıyla kullanıldı; ZIP için GET ve DAV ETag eşleşti. Test aracı bu ayrımı korur.

## Kota ve kapasite

Koşuda servis hesabı kullanımı 64.934.262 byte, kullanılabilir kota ise sınırsız/belirsiz olarak bildirildi. Bu sonuç sıfır boşluk veya sınırsız fiziksel disk kanıtı değildir. Grup kullanımı 77.064.632 byte ve kullanılabilir kota 996.677.192 byte olarak doğrulandı. Eşzamanlı kullanıcı işlemleri nedeniyle kesin kota artış/azalışı iddia edilmez.

Host dosya sisteminde yaklaşık 133 GiB boşluk görüldü; bu, arşiv servis bütçesini kendiliğinden tanımlamaz. `ARCHIVE_SERVICE_CAPACITY_BYTES` canlıda tanımlı değildi. Yeni sürüm, sonlu sağlayıcı kapasitesi veya açık operatör bütçesi olmadan ZIP admission'ını güvenli biçimde reddeder. Kullanıcı 6 Ekim 2026 tarihinde başlangıç bütçesini **20 GiB** olarak belirledi: yayın environment planında `ARCHIVE_SERVICE_CAPACITY_BYTES=21474836480` kullanılacak. Bu değer toplam servis kapasite bütçesidir; mevcut sağlayıcı kullanımı ve bekleyen rezervasyonlar düşülür, her işe ayrı 20 GiB verilmez. Canlı ayar değiştirilmedi.

## Kanıt ve temizlik

Başarılı koşunun sentetik kimliği `FileHub-Acceptance-c82521c0-fe7b-4620-9b3d-6bd19b6d94c0`; UTC zamanı `2026-10-05T21:56:22.141Z` idi. 10 PROPFIND, iki MKCOL, üç PUT, altı GET, bir MOVE ve beş DELETE isteği çalıştı. Testin kendi dosya ve klasörleri temizlendi.

Önceki beş denemenin yalnız sentetik UUID klasörleri de açık kimliklerle, beklenen içerik hash'i ve güçlü DAV ETag kontrolünden sonra temizlendi. Son salt okunur envanter hem servis hesabında hem test mount'unda kalan sentetik klasör sayısını sıfır doğruladı. İki mevcut PM2 servisi online kaldı. Geçici test bundle'ı ve boş geçici klasörü kaldırıldı; kaynak ve yeniden üretilebilir test aracı yerel Git'te korunur. Mevcut kullanıcı dosyası silinmedi veya değiştirilmedi.

Test aracı `server/scripts/accept-real-services.ts` içindedir. Açık `--allow-service-fixtures`, mevcut repository ve ClamAV socket yolu ister. Toplu silme/glob temizliği yoktur; `--cleanup-fixture` yalnız bir tam sentetik UUID kabul eder. Yetkilendirme, bilinmeyen/tekrarlı argüman ve geniş silme yolu reddi iki unit testle doğrulandı. Credential yalnız sunucunun mevcut environment'ından okundu; bu kanıta, kaynak dosyaya veya yeni credential dosyasına kaydedilmedi.

Koşuda kullanılan SHA-256 değerleri:

| Kaynak | SHA-256 |
|---|---|
| Test aracı | `dca52eddda7e1670b22e9da8f20420b56beb027c34836cfce28f2009318893a7` |
| Nextcloud adaptörü | `9b9d577f72c9ac4efb47d46e325c0c8e98c296d8bb97928af5957d55d3cc9d91` |
| Malware adaptörü | `d114804dfdf6940a4ef2a89b0055c8c692d71a3fa6830a06ee63f04c540f208d` |
| Çalıştırılan bundle | `14a66d17ab11db787e17fd515c93b0a232dd69c419656a8498c73598e6943e61` |
| Lockfile | `a1fb7bf94d617fa915f9efdff60b510abd69dc27b36cfc692c1d6f3b3fc4a0b4` |

## Yayın kabulünden farkı

Bu koşu gerçek servis protokolünü ve scanner motorunu doğrular. İzole kabul veritabanıyla gerçek provider üzerinde journal/observer kurtarması, cross-mount yönlendirme ve aynı release SHA ile güvenli canlı-sürüm migration kabulü ayrıca izlenir. Uygulama veritabanına yazılmadığından bu işlemlerin yayın kabulü yapılmış sayılamaz. Sağlayıcı imajından restore tatbikatı kullanıcı kararıyla kapsam dışıdır; bu belge geri yüklenebilirlik veya sıfır veri kaybı garantisi vermez.
