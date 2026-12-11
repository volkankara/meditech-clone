# Gerçek Nextcloud ve ClamAV servis kabulü

## 17 Kasım 2026 — Güncel yayın kabulü

`32672f62bed4a2b9fccf0587f8f24e26f23764e8` kaynağı Linux x64 Node 22.23.2 ile gerçek Nextcloud ve ClamAV üzerinde tekrar doğrulandı. Servis fixture'ı `FileHub-Acceptance-5ac43d0d-7100-4c79-b110-00445a5a5591` için 10:49:20 UTC'de PASS: küçük/20 MiB CLEAN, bellekte EICAR reddi, olmayan socket'te fail-closed, literal dosya yolu, PUT/GET/SHA, same-mount MOVE ve ZIP güçlü ETag/koşullu yazım/indirme/silme geçti. Üç PUT, altı GET, bir MOVE, 10 PROPFIND ve beş DELETE kullanıldı; yalnız test dosyaları ve klasörleri temizlendi. Canlı uygulama veritabanına yazılmadı.

Ardından `FileHub-Acceptance-a958792a-f7ae-4cd9-baac-d0912988b619`, ayrı ve yeni `filehub_acceptance_3d7cb25a08b24e73953ee73c8376931a` veritabanında gerçek provider rollback/recovery kabulünü geçti. Değiştirilemez commit makbuzu korundu, SQL rollback sonrası koşullu temizlik ve idempotent tekrar doğrulandı; iki mount arasındaki MOVE telafi edildi. Observer COMPLETE: bir bilinen dosya, sıfır eksik/bilinmeyen. Canlı veritabanından yalnız iki mount'un metadata'sı okundu; canlı kayıtlar kopyalanmadı veya değiştirilmedi. Taze katalog koruması yeni migration'ların 12 tür/16 şema kaydını açıkça doğrular; kullanıcı/belge/alan/journal için boşluk şartı korunur.

Kurtarma fixture'ında iki PUT ve iki MOVE kullanıldı. Dosyalar taze içerik/ETag kanıtıyla koşullu temizlendi. Aşağıda açıklanan aynı Nextcloud klasör precondition sınırı nedeniyle, yalnız altı doğrulanmış boş UUID test klasörü için açık non-atomic directory cleanup seçeneği kullanıldı; üretim dosya silme davranışı değiştirilmedi. Cluster durduruldu; sentetik veritabanı canlı verinin kopyası değildir.

Bu kabulün ardından kullanıcı yetkisiyle gerçek canlı migration ve PM2 geçişi de tamamlandı; [yayın kaydı](production.md) veri korunumu, sağlık, ERP yapılandırması ve mevcut sayaç farkını ayrı raporlar. Aşağıdaki 6 Ekim kayıtları tarihsel kanıttır.

## 6 Ekim 2026 — Tarihsel servis kabulü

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

İlk koşu gerçek servis protokolünü ve scanner motorunu doğrular. Aşağıdaki ikinci koşu gerçek provider üzerinde journal/observer kurtarması ve alanlar arası MOVE telafisini ayrıca doğrular. Canlı uygulama veritabanına yazılmadığından aynı release SHA ile gerçek canlı-sürüm migration, ERP/proxy ve PM2 yayın kabulü yapılmış sayılmaz. Canlı verinin kopyalanması kullanıcı tarafından reddedilmiştir; dump/clone/export alınmadı. Sağlayıcı imajından restore tatbikatı kullanıcı kararıyla kapsam dışıdır; bu belge geri yüklenebilirlik veya sıfır veri kaybı garantisi vermez.

## Gerçek depolama journal ve observer kabulü

6 Ekim 2026 01:20 Europe/Istanbul itibarıyla ikinci servis kabulü geçti. Güncel 35 migration yalnız boş, yeni yerel sentetik veritabanına uygulandı. Linux x64 Node v22.23.2 test bundle'ı bu veritabanına yalnız loopback SSH ters tüneli üzerinden bağlandı; Prisma v6.19.3 Linux engine kullanıldı. Canlı veritabanı kopyalanmadı, okunmadı veya değiştirilmedi. Gerçek Nextcloud ve ClamAV ayarları mevcut sunucu environment'ından okundu; secret yereldeki bundle'a taşınmadı.

| Kontrol | Doğrulanan sonuç |
|---|---|
| PUT sonrası SQL rollback | Gerçek 97 byte dosya yazıldı; belge/sürüm/sayaç/teknik makbuz transaction'ı geri alındı. Scoped recovery dosyayı koşullu temizledi, rezervasyonu bıraktı ve journal `ROLLED_BACK` oldu. |
| Recovery tekrarı | Aynı operation tekrar kurtarıldığında ikinci dosya veya sayaç mutasyonu oluşmadı. |
| Commit sonrası kayıp yanıt | Gerçek ikinci PUT ve domain/immutable receipt birlikte commit edildi. Gecikmiş kurtarma commit edilmiş dosyayı ve makbuzu korudu; sayaç 97 byte, rezervasyon sıfır kaldı. |
| Metadata sürümleri | İki metadata sürümü aynı fiziksel blob'u paylaştı. Observer tek fiziksel dosya saydı. |
| Sınırlı gerçek observer | `COMPLETE`; beklenen, gözlenen ve bilinen dosya sayıları bir; eksik, boyut uyuşmazlığı ve bilinmeyen giriş sayıları sıfır. Kanıt ve DB fingerprint hash'leri doğrulandı; sayaç değiştirilmedi. |
| Alanlar arası MOVE | Aynı sentetik belge klasörü iki gerçek Group Folder arasında taşındı. Domain commit olmadan recovery klasörü kaynağa döndürdü; kaynak sayacı 97, hedef sıfır, hedef rezervasyonu sıfır kaldı; journal `ROLLED_BACK` oldu. |
| Son temizlik | Yalnız test aracının oluşturduğu dosyalar ve klasörler kaldırıldı. İki fixture root'unun 404 olduğu `2026-10-05T22:20:01.931Z` tarihinde ayrıca doğrulandı. |

Bu koşu bütün canlı alanların byte/sayaç eşitliği veya büyük/eşzamanlı production yük garantisi değildir. Observer içerik checksum taraması değildir; bu fixture'ın dosya hash'leri ayrı GET kanıtıyla doğrulandı. İzole sentetik kayıtlar canlı veri migration provasının yerine geçmez.

### Test klasörü temizliği sınırı

Nextcloud 34'te dosya DELETE `If-Match` ile sürüm koşulunu uygular; klasör DELETE aynı güçlü DAV ETag ile 412 döndürdü. [Nextcloud stable34 Sabre precondition uygulaması](https://raw.githubusercontent.com/nextcloud/3rdparty/stable34/sabre/dav/lib/DAV/Server.php) ETag karşılaştırmasını yalnız `IFile` için yapar. Bu nedenle test aracı, açık `--allow-empty-fixture-directory-cleanup` seçeneğiyle yalnız kendi gerçek MKCOL 201 makbuzuna sahip UUID test klasörlerini; tekrar bounded boşluk, self/path ve değişmemiş DAV ETag kanıtından sonra normal DELETE ile temizledi. Altı boş fixture klasörü için kullanılan bu seçenek **atomik eşzamanlı klasör silme garantisi değildir**. Bilinmeyen çocuk, değişmiş etiket veya sahip olunmayan yol temizliği durdurur. Dosyalarda koşulsuz silme fallback'i yoktur; üretim belge/ZIP temizliği ve erişim kuralları değiştirilmedi.

İlk başarısız journal denemesinin beş boş UUID klasörü de ayrı, açık kimlikli bounded boşluk kontrolünden sonra temizlendi; test blob'u bundan önce beklenen içerik ve güçlü DAV ETag ile koşullu silinmişti. Geçici bundle, engine ve schema dosyaları kaldırıldı, boş `/tmp` test dizini silindi. Ters tünel ve SSH master kapatıldı. Mevcut portal/API PID'leri değişmedi; deploy, servis restart veya canlı migration yapılmadı.

### Yeniden üretilebilir kaynak

Test aracı `server/scripts/accept-real-storage-recovery.ts`; güvenlik kaynak commit'i `bec3b7e`, fixture `FileHub-Acceptance-b88caa71-f9b9-4bea-9cd0-20de88f9a9f3` idi. Açık fixture izni, tam UUID, yalnız `acceptance_<32 hex>` yerel schema/veritabanı ve ters tünelin loopback portu zorunludur. Yeni migration kataloğu dışındaki her tablonun boş olduğu doğrulanır; mevcut kullanıcı veya alan sahiplenilmez. Dokuz unit koruması scope, percent-hex eşdeğerliği, gerçek dosya adı harf duyarlılığı, değişmiş içerik/ETag, bilinmeyen çocuk ve dosyada fallback reddini doğrular. Credential-bearing raw hata/URL/stack çıktıları bastırılır.

| Kaynak | SHA-256 |
|---|---|
| Journal kabul aracı | `4c3db9021bbf3b8041cce556c781aa4717d960eb67256db49a70992f6b5262f0` |
| Çalıştırılan journal bundle | `c9aafa3650182f8dbb20bc4a9e855d32e5158a63fabae8627e25730c93ceb1f0` |
| Linux Prisma engine | `a2924eab1c78a0a7bb67edac5738939fa10589ef073af5542f53812a22e4a7d8` |

Test aracının üst-seviye sayımları 10 MKCOL, iki PUT, 10 DELETE, dokuz PROPFIND ve iki MOVE'dur. Bunlar bütün telafi/stat/GET wire isteklerinin toplamı değildir; güvenlik wrapper'ının çağrı sayımlarıdır.
