# Buray File Hub — Mimari Kararlar

## Amaç ve sınırlar

Buray File Hub, şirket çalışanlarına Nextcloud'un klasik arayüzünü göstermeden ortak alan, üye, izin ve büyük dosya yükleme deneyimi sunar. Portal dosya baytlarını hiçbir zaman kendi veritabanına veya Nextcloud `data` dizinine yazmaz. Tüm dosya işlemleri resmi WebDAV/OCS sınırından geçer.

İlk üretim hedefi Ubuntu 22.04 LTS, Nginx, ayrı Linux servis kullanıcıları, Node.js 22, PostgreSQL 16 ve Nextcloud 34'tür. Ana sürüm yükseltmeleri ayrı bakım çalışması olarak ele alınır.

## Bileşenler

```text
Tarayıcı
   │ HTTPS + HttpOnly oturum çerezi
   ▼
Nginx
   ├── /api/* ───────────► Fastify API (dosya-merkezi Linux kullanıcısı)
   ├── /healthz ─────────► Fastify health check
   └── /* ───────────────► React portal
                              │
                              ├── PostgreSQL (portal metadatası + Belge Merkezi üstverisi/sayfa metni)
                              ├── Nextcloud API sınırı
                              │     ├── WebDAV / groupfolders (+ `.belge-merkezi` sistem klasörü)
                              │     ├── WebDAV chunk upload v2
                              │     ├── OCS Share API
                              │     └── Group Folders REST API
                              └── Dış sağlayıcılar (isteğe bağlı)
                                    ├── OpenAI Responses API (sözleşme incelemesi)
                                    └── Gmail API, yalnız okuma (belge kabul)

PostgreSQL DocumentJob / DmsOutbox ──► ayrı DMS worker ──► Nextcloud + izole PDF/OCR işlemcisi
Tarayıcı PDF.js / Tesseract.js / Mammoth: yalnız geliştirme profilinde alternatif işleme
```

PostgreSQL; kullanıcı eşlemesi, ortak alan sahipliği, portal izinleri, opaque oturumlar, upload oturumları, public-share referansları, arşiv işleri, ayarlar ve audit loglarını tutar. Dosya içeriği, sürümler, çöp kutusu ve fiziksel depolama Nextcloud'dadır. Belge Merkezi (akıllı belge yönetimi) belge üstverisini, sürüm kayıtlarını, aranabilir sayfa metnini, onay kararlarını, sözleşme incelemelerini ve belge kabul yönlendirmesini PostgreSQL'de tutar; belge dosyaları ilgili ortak alanın Team Folder'ındaki `.belge-merkezi` sistem klasörüne yazılır. Ayrıntılar [Belge Merkezi belgesinde](document-management.md).

## Ortak alan sahipliği

Her ortak alan bir Nextcloud **Team/Group Folder** ile eşleşir. Bu tercih, alanı oluşturan kişinin home dizinine bağlamaz ve kullanıcı silinse bile veriyi korur. Nextcloud'un resmi Group Folders uygulaması her alanın dosya, çöp ve sürüm verilerini `__groupfolders/<id>` altında yönetir ve kullanıcıya ayrı WebDAV yüzeyi sunar.

Portal `SharedSpace.nextcloudFolderId` alanında yalnızca Nextcloud referansını tutar. Portal sahibi organizasyonel sahipliktir; fiziksel sahip değildir. Company Public alanlar özel bir `filehub-company` Nextcloud grubu üzerinden bağlanır. Private alanlar alan-özel gruplarla veya Group Folders ACL ile sınırlandırılır. Portal yetkisi her API çağrısında ayrıca doğrulanır; Nextcloud izinleri savunmanın ikinci katmanıdır.

## Kimlik doğrulama ve yetkilendirme

- Portal kullanıcı parolaları Argon2id ile hashlenir.
- Login başarılı olduğunda 256 bit rastgele opaque token üretilir; tarayıcıya yalnız `Secure`, `HttpOnly`, `SameSite=Strict` çerezi gider, veritabanında tokenın SHA-256 özeti tutulur.
- Parola değişikliği, pasifleştirme ve admin reset işlemleri kullanıcının tüm oturumlarını iptal eder.
- CSRF koruması, same-origin kontrolü ve değiştirici isteklerde CSRF tokenı birlikte uygulanır.
- Yetkilendirme URL'den gelen kimliğe güvenmez. `spaceId + session.userId` birleşimiyle üyelik/rol çözülür; sonra istenen açık izin denetlenir.
- `VIEW`, `DOWNLOAD`, `UPLOAD`, `EDIT`, `DELETE`, `SHARE`, `APPROVE` ayrı bitlerdir. Arayüz rolleri bu bitlerin adlandırılmış paketleridir; `APPROVE` Belge Merkezi onay kararları içindir ve `REVIEWER` ile `MANAGER` rollerinde bulunur.
- Sistem yöneticisi ayrı `SYSTEM_ADMIN` rolüdür ve ortak alan içerik erişimi sağlamaz. İçerik erişimi sahiplik, şirket görünürlüğü veya üyelikten türetilir.
- Açıkça yetkilendirilmiş `fyodor.dostoyevski`, `bugra.korucu`, `volkankara` ve `sila.cakmak` hesapları için eski FileHub ortak alan yönetiminde sanal sahiplik istisnası vardır. Bu istisna DMS politika motoruna aktarılmaz. Kullanıcının istediği ActivityLog muafiyeti aynı hesap adlarına bağlıdır; sürüm, karar, numara ve teknik depolama kanıtları bu muafiyetin dışında kalır.
- Güncel belgeyi görmek veya indirmek geçmiş sürüme erişim vermez. Geçmiş dosya, metin, sürüm metadata'sı ve eski sürüme sabitlenmiş şablonlar `document.view_history` ister. PDF envanter yalnız görülebilen belgelerin güncel sürüm numarasını içerir, sürüm geçmişi vermez; ZIP yayın/indirme kontrolü de bu sınırı uygular.

## Upload mimarisi

Nextcloud WebDAV Chunked Upload v2 kullanılır. Resmi protokolde her yükleme için benzersiz bir klasör `MKCOL` ile açılır, 5 MiB–5 GiB arası parçalar sıralı numaralarla `PUT` edilir ve `.file` kaynağı hedefe `MOVE` edilerek birleştirilir. Her istekte `Destination` ve quota kontrolü için `OC-Total-Length` gönderilir. Nextcloud inaktif upload klasörlerini 24 saat sonra temizlediğinden portal oturumu da 23 saatte expire olur.

Tarayıcı bütün dosyayı RAM'e almaz. Varsayılan 10 MiB dilimler, aynı anda en fazla 3 dosya ve dosya başına sıralı chunk kullanılır. Hafif fingerprint:

```text
SHA-256(filename | size | lastModified | first-1MiB | last-1MiB | user | space | target)
```

Yerel pause/resume bilgisi IndexedDB'de, otoritatif byte/chunk durumu PostgreSQL ve Nextcloud'da tutulur. Başka cihazda devam etme ancak kullanıcı aynı dosyayı yeniden seçip hafif fingerprint doğrulamasını kabul ettikten sonra yapılır. Sessiz overwrite yoktur; tamamlanmış hedefte `replace`, `rename` veya `cancel` seçimi zorunludur.

## Tutarlılık modeli

Nextcloud ve PostgreSQL arasında dağıtık transaction yoktur. Bu yüzden dış kaynak oluşturma işlemleri telafi edilebilir sıra izler:

1. Portal satırı `PROVISIONING` durumunda oluşturulur.
2. Nextcloud Team Folder/API kaynağı oluşturulur.
3. Dış kimlik portal satırına yazılır ve durum `ACTIVE` olur.
4. Adım 2 başarısızsa portal satırı `FAILED` olur; tekrar denenebilir.
5. Adım 3 başarısızsa job, Nextcloud kaynağını sorgulayıp idempotent biçimde uzlaştırır.

Silme işlemleri önce portal erişimini kapatır, sonra Nextcloud işlemini yürütür. Dosya silme Nextcloud trashbin mekanizmasını kullanır.

## Şablondan üretim ve numara rezervasyonu

DOCX üretimi sırasında SQL transaction'ı Nextcloud yazımı veya antivirüs taraması boyunca açık tutulmaz. Kısa bir transaction, istek kimliğini kullanıcı/hedef alan/şablon sürümü/içerik özetiyle bağlayan `DocumentGenerationRequest` kaydını ve numara tahsisini oluşturur. Belge bilgileri ve tahsis sonucu değiştirilemez; yalnız süreli işlem hakkının tokenı ve bitiş zamanı yenilenebilir. Önizleme bu kayıtları oluşturmaz ve numara tüketmez.

Aynı istek yeniden geldiğinde ayrılan numara ve normalize edilmiş metadata kullanılır; ikinci belge veya numara açılmaz. Başarısız üretimin rezervasyonu korunur ve başka belgeye verilmez. Bu nedenle başarısız üretimler numara dizisinde henüz belgeye dönüşmemiş tahsisler bırakabilir; aynı isteğin tekrarında bunlar kullanılır. Normal dosya yüklemesinin numarası hâlâ son belge transaction'ında tahsis edilir ve başarısız transaction ile geri alınır.

Fiziksel yazım mevcut `StorageOperation` journal'ı, kota rezervasyonu ve fenced lease üzerinden yapılır. Son kısa transaction; üretim tokenını, güncel şablon/tür durumunu ve depolama tokenını yeniden denetleyip belge, sürüm, iş, kota, teknik commit makbuzu ve gerekli audit kaydını birlikte yazar. Dosya işlemi başarısızsa mevcut kurtarma mekanizması çalışır. Üretim/önizleme, normal yükleme ve dosya inceleme aynı API örneğinin sınırlı eşzamanlılık kuyruğunu paylaşır.

Sanal klasör oluşturma, güncelleme ve silme işlemleri de kendi audit kayıtlarıyla aynı transaction'dadır. Audit hatasında kullanıcı işlemi geri alınır. Kayıtlı filtreler dosya veya belge kopyası oluşturmaz; sonuçlar her okumada mevcut DMS yetkileriyle yeniden hesaplanır.

## Kota ve disk güvenliği

Kota üç katmanda uygulanır: kullanıcı limiti, ortak alan limiti ve global depolama eşiği. Upload oturumu açılırken bekleyen upload boyutları da hesaba katılır. Nextcloud'a her chunkta `OC-Total-Length` gönderilir. Varsayılan global eşikler %80 uyarı, %90 kritik, %95 yeni upload engeli olup `SystemSetting` üzerinden değişir.

## Arşiv, backup değildir

`ArchiveJob`, kullanıcının talep ettiği indirilebilir export işidir; disaster-recovery backup değildir. İlk sürümde `DownloadArchiveProvider` uygulanır. Uzun işler HTTP request yaşam döngüsünde çalışmaz; PostgreSQL tabanlı job tablosu ve ayrı worker kullanılır. Object storage geldiğinde `ArchiveProvider` arayüzüne S3/B2/Wasabi adaptörü eklenebilir.

## Resmi entegrasyon kaynakları

- [Nextcloud Chunked Upload v2](https://docs.nextcloud.com/server/latest/developer_manual/client_apis/WebDAV/chunking.html)
- [Nextcloud WebDAV işlemleri](https://docs.nextcloud.com/server/stable/developer_manual/client_apis/WebDAV/basic.html)
- [Nextcloud OCS Share API](https://docs.nextcloud.com/server/latest/developer_manual/client_apis/OCS/ocs-share-api.html)
- [Nextcloud Group Folders](https://github.com/nextcloud/groupfolders)
- [Group Folders OpenAPI](https://raw.githubusercontent.com/nextcloud/groupfolders/master/openapi.json)
