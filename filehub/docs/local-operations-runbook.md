# Yerel Operasyon ve Kurtarma Runbook'u

Bu belge geliştirme/QA ortamı içindir. Kullanıcının talebi gereği deploy komutu çalıştırılmaz; servisler yalnız yerelde ayağa kaldırılır.

## Servis sınırı

| Servis | Yerel adres | Hazır olma kanıtı |
|---|---|---|
| Portal | `http://localhost:3002` | HTML `200`, güvenlik başlıkları |
| API | `http://127.0.0.1:4100` | `/healthz` ve `/readyz` |
| PostgreSQL | Gömülü yerel test kümesi, `127.0.0.1:5433` | Prisma sorgusu, migration kabulü |
| Nextcloud test çifti | `http://127.0.0.1:8081` | `/status.php`, sentetik WebDAV/OCS |

`/healthz` yalnız API prosesinin canlı olduğunu; `/readyz` PostgreSQL ve yapılandırılmış Nextcloud erişiminin birlikte hazır olduğunu bildirir. Test çifti üzerindeki readiness gerçek Nextcloud kabulü değildir. Hazır olma yanıtı bağlantı dizesi, kullanıcı adı veya hata gövdesi döndürmez.

## Günlük başlangıç ve kontrol

```bash
npm run stack:local
curl -fsS http://127.0.0.1:4100/readyz
```

`stack:local`, migration ve yerel kullanıcı fixture'larını hazırlar; PostgreSQL, test storage, API, portal ve DMS worker süreçlerinin sahibidir. Varsayılan başlangıç yerel veriyi sıfırlamaz; `--reset` yalnız açıkça istenen test sıfırlaması içindir. QA kullanıcı/parolaları `.local/` altında tutulur, canlı kimlik değildir. Ctrl+C veya yakalanabilir kapanış sinyali sahip olunan süreçleri kapatır. Gerçek servis geliştirme alternatifi Docker compose dosyasını ve ayrı ortam değişkenlerini kullanabilir; bu alternatif otomatik QA yığını veya mevcut canlı kurulum ile aynı değildir.

Tam yerel doğrulama paketi test veritabanı ve Nextcloud test çifti durumunu sıfırlar; açık yerel yığın varken çalıştırmayın:

```bash
npm run check:local
git diff --check
```

## Migration yaklaşımı

- Migration dosyaları değişmez release girdisidir; uygulanmış migration yeniden yazılmaz.
- Şema değişiklikleri expand/contract sırasını izler: önce geriye uyumlu yeni alan/tablo, sonra uygulama geçişi, en son eski alanın kaldırılması.
- `prisma migrate deploy` öncesinde PostgreSQL ve Nextcloud tutarlı yedeği alınır.
- Kod rollback'i önceki release'e dönüşle yapılabilir; veri migration'ı otomatik geri alınmaz. Geri dönüş gerektiğinde onaylı forward-fix veya doğrulanmış tam restore kullanılır.
- Temiz kurulum doğrulaması boş, geçici PostgreSQL veritabanında bütün migration'ların sıfırdan uygulanması ve `prisma validate` ile yapılır.

## PostgreSQL yedek ve geri yükleme tatbikatı

6 Ekim 2026 kullanıcı kararıyla gerçek sağlayıcı sunucu imajının ayrı ortamda geri yüklenmesi tatbikatı bu sürümde zorunlu değildir. Aşağıdaki geri yükleme adımları ihtiyaç halinde kullanılacak operasyon referansıdır; yapılmış test veya doğrulanmış geri dönüş garantisi değildir. Yedek koruma, migration öncesi veri güvenliği ve depolama kurtarma kontrolleri devam eder.

Kullanıcı 6 Ekim 2026 tarihinde canlı verilerin kopyalanmasını da reddetmiştir. Bu çalışma kapsamında canlı veritabanına `pg_dump`, clone veya export uygulanmaz; kabul veritabanları yalnız yerel sentetik kayıtlar içerir. Aşağıdaki restore referansı yeni bir yetkilendirme değildir. İleride ayrıca onaylanmış bir tatbikatta custom-format `pg_dump` kullanılabilir; üretim veritabanının üzerine değil ayrı, açıkça adlandırılmış geçici veritabanına restore edilir.

Minimum karşılaştırma: migration tablosu, kullanıcı, ortak alan, üyelik, upload, public share, archive ve `ActivityLog` satır sayıları. DMS için `Document`, `DocumentVersion`, `DocumentPage`, `DocumentJob`, `DmsOutbox`, belge türü/dinamik alan şemaları, kod tahsisleri, ilişkiler, rol/yetki/vekalet ve workflow kararları, saklama politikaları ve bildirim kayıtları ayrıca karşılaştırılır. Release'te bulunan depolama journal'ı ve saklama inceleme/karar/kanıt tabloları da kapsama alınır. Append-only/immutable trigger'ların restore edilen şemada bulunduğu ve UPDATE/DELETE girişimlerini reddettiği ayrıca kontrol edilir.

Satır sayısı tek başına yeterli değildir: güncel ve yayımlanmış sürüm pointer'larının doğru belgeye bağlı olduğunu, her seçilen sürümün Nextcloud mount/yolunda bulunduğunu ve indirilen gerçek dosyanın byte boyutu/SHA-256 değerinin `DocumentVersion` ile eşleştiğini doğrulayın. Aynı fiziksel dosyayı paylaşan metadata sürümlerini ayrı dosya gibi saymayın. En az bir güncel, bir eski/yayımlanmış ve bir departmana taşınmış belgeyle; açık ve kısıtlı kullanıcıların erişim sonuçlarıyla örnekleyin. Karantina ve açık DENY geri yükleme sonrası da dosya erişimini engellemelidir.

Kuyruk ve journal'ı restore sonrasında körlemesine temizlemeyin: eski PROCESSING lease'leri yeni token ile geri alınmalı, aynı işlem iki kez sürüm veya kota artışı üretmemeli; belirsiz fiziksel konumlar insan kontrolüne ayrılmalıdır. Tatbikatın snapshot zamanı, release/migration seviyesi, örneklem kimlikleri, checksum sonuçları, gerçek veri kaybı penceresi (RPO) ve geri dönüş süresi (RTO) kayıt altına alınır. Bu runbook kontrol listesidir; tamamlanmış tatbikat kanıtı değildir.

## Nextcloud tutarlı yedek

Tutarlı set şu dört parçayı aynı bakım penceresinde içerir:

1. Nextcloud bakım modu (`occ maintenance:mode --on`).
2. `nextcloud-db` PostgreSQL dump'ı.
3. `nextcloud-html` volume'u (config ve uygulamalar).
4. `nextcloud-data` volume'u (dosya içeriği).

Kopya tamamlanınca bakım modu kapatılır. Restore tatbikatında dump ayrı geçici veritabanına; iki volume ayrı geçici Docker volume'larına alınır. Kaynak/hedef dosya sayısı ve toplam byte karşılaştırılır. Sonrasında test Nextcloud örneğiyle `occ status`, bir örnek dosya indirme ve Group Folders mount kontrolü yapılır.

## Sağlayıcı tam sunucu imajı kabulü

Mevcut günlük tam sunucu imajı yedeği kullanılacaktır. Sağlayıcıyla gerçek snapshot zamanı, saklama süresi, PostgreSQL ve Nextcloud volume kapsamı, uygulamadan bağımsız yedek erişimi ve geri yükleme yöntemi teyit edilir. Kullanıcı 6 Ekim 2026 tarihinde ayrı ortamda gerçek yedekten geri dönüş tatbikatını kapsamdan çıkarmıştır; bu test için ortam bilgisi beklenmez. İleride tatbikat yapılırsa canlı sunucuya dokunmadan izole bir örnek kullanılmalı; dış entegrasyonlar, e-posta/bildirim gönderimi ve production işçileri doğrulama tamamlanana kadar kapalı tutulmalıdır.

İmajın alınması, veritabanı ile dosyaların aynı tutarlı anda kaydedildiğini tek başına kanıtlamaz. Snapshot/maintenance yöntemi ve gerekiyorsa koordineli servis durdurma adımları sağlayıcıyla netleştirilir. ZIP arşiv metadata/yetki/kuyruk yedeğinin yerine geçmez. Restore tatbikatı yapılmadığı için geri yüklenebilirlik, snapshot tutarlılığı, RPO ve RTO doğrulanmamıştır; yalnız bu belirsizlikler kabul edilmiş operasyon riski olarak kaydedilir, zorunlu yayın engeli sayılmaz. Bu karar diğer gerçek servis, migration veya depolama kurtarma kabulünü kaldırmaz.

## Arıza senaryoları

- **PostgreSQL kapalı:** `/readyz` `503`; mutasyon yapılmaz. Veritabanı döndüğünde API yeniden hazır olur.
- **Nextcloud kapalı:** `/readyz` `503`; dosya işlemleri kullanıcıya eyleme dönük servis hatası verir. Secret veya Nextcloud ham yanıtı dönmez.
- **Provisioning yarıda kaldı:** alan sahibinin listesinde “Kurulum hatası · yeniden dene” görünür. `/api/spaces/:id/reconcile` deterministik mount adını bulur veya oluşturur, grup/kotayı yeniden uygular ve sonucu audit'e yazar.
- **Stale arşiv işi:** 90 saniyelik lease, 20 saniyelik heartbeat ve 30 dakikalık toplam iş süresi kullanılır. Lease'i sona ermiş `PROCESSING` iş FAILED olur; körlemesine aynı hedefe yeniden yazılmaz. Journal kanıtlı nesneyi koşullu temizler, belirsiz PUT ve kanıtsız legacy paketi REVIEW_REQUIRED olarak korur. READY paket 7 gün sonunda önce indirmeye kapatılır; fiziksel temizlik bundan sonra yürür. [Dar operatör akışı](backup-and-archive.md) reservation ve teknik kanıtı elle silmeden incelemeyi sağlar.
- **Stale upload:** istemci IndexedDB metadata'sından kullanıcıya ait oturumu duraklatılmış olarak yükler; aynı dosya adı/boyut/değiştirilme zamanı doğrulanmadan devam etmez.

## Release/no-release kapısı

`/readyz`, production dependency audit'i, lint, TypeScript, build, unit, SSR, integration, gerçek tarayıcı rol matrisi, erişilebilirlik ve responsive kontrolleri yeşil değilse release kararı verilmez. Kalan upstream build-tool riski release notunda açıkça kabul edilmeden production-ready sonucu yazılmaz.
