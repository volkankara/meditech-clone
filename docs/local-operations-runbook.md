# Yerel Operasyon ve Kurtarma Runbook'u

Bu belge geliştirme/QA ortamı içindir. Kullanıcının talebi gereği deploy komutu çalıştırılmaz; servisler yalnız yerelde ayağa kaldırılır.

## Servis sınırı

| Servis | Yerel adres | Hazır olma kanıtı |
|---|---|---|
| Portal | `http://localhost:3002` | HTML `200`, güvenlik başlıkları |
| API | `http://127.0.0.1:4100` | `/healthz` ve `/readyz` |
| PostgreSQL | Docker `postgres` | `pg_isready`, Prisma sorgusu |
| Nextcloud | `http://127.0.0.1:8080` | `/status.php`, WebDAV/OCS duman testi |

`/healthz` yalnız API prosesinin canlı olduğunu; `/readyz` PostgreSQL ve Nextcloud erişiminin birlikte hazır olduğunu bildirir. Hazır olma yanıtı bağlantı dizesi, kullanıcı adı veya hata gövdesi döndürmez.

## Günlük başlangıç ve kontrol

```bash
docker compose up -d postgres nextcloud-db nextcloud
npm run db:deploy
npm run dev:api
npm run dev
curl -fsS http://127.0.0.1:4100/readyz
```

Doğrulama paketi:

```bash
npm run db:validate
npm run lint
npm run build:api
npm test
npm run test:integration
npm audit --omit=dev
git diff --check
```

## Migration yaklaşımı

- Migration dosyaları değişmez release girdisidir; uygulanmış migration yeniden yazılmaz.
- Şema değişiklikleri expand/contract sırasını izler: önce geriye uyumlu yeni alan/tablo, sonra uygulama geçişi, en son eski alanın kaldırılması.
- `prisma migrate deploy` öncesinde PostgreSQL ve Nextcloud tutarlı yedeği alınır.
- Kod rollback'i önceki release'e dönüşle yapılabilir; veri migration'ı otomatik geri alınmaz. Geri dönüş gerektiğinde onaylı forward-fix veya doğrulanmış tam restore kullanılır.
- Temiz kurulum doğrulaması boş, geçici PostgreSQL veritabanında bütün migration'ların sıfırdan uygulanması ve `prisma validate` ile yapılır.

## PostgreSQL yedek ve geri yükleme tatbikatı

Portal veritabanı için custom-format `pg_dump` kullanılır. Tatbikat üretim veritabanının üzerine dönmez; ayrı, açıkça adlandırılmış geçici veritabanına restore edilir. Tablo ve kritik satır sayıları karşılaştırıldıktan sonra geçici veritabanı kaldırılır.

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

Mevcut günlük tam sunucu imajı yedeği kullanılacaktır. Sağlayıcıyla gerçek snapshot zamanı, saklama süresi, PostgreSQL ve Nextcloud volume kapsamı, uygulamadan bağımsız yedek erişimi ve geri yükleme yöntemi teyit edilir. Canlı sunucuya dokunmadan izole bir örneğe geri dönüş tatbikatı yapılır. Geri yüklenen örnekte dış entegrasyonlar, e-posta/bildirim gönderimi ve production işçileri doğrulama tamamlanana kadar kapalı tutulur.

İmajın alınması, veritabanı ile dosyaların aynı tutarlı anda kaydedildiğini tek başına kanıtlamaz. Snapshot/maintenance yöntemi ve gerekiyorsa koordineli servis durdurma adımları sağlayıcıyla netleştirilir; yalnız crash-consistent imaj varsa PostgreSQL/Nextcloud kurtarma sonuçları ve yukarıdaki DMS bağ/checksum kontrolleri özellikle kaydedilir. ZIP arşiv, metadata/yetki/kuyruk yedeğinin veya bu tatbikatın yerine geçmez. Sunucu bilgileri ve izole restore kanıtı olmadan bu yayın kapısı kapatılmaz.

## Arıza senaryoları

- **PostgreSQL kapalı:** `/readyz` `503`; mutasyon yapılmaz. Veritabanı döndüğünde API yeniden hazır olur.
- **Nextcloud kapalı:** `/readyz` `503`; dosya işlemleri kullanıcıya eyleme dönük servis hatası verir. Secret veya Nextcloud ham yanıtı dönmez.
- **Provisioning yarıda kaldı:** alan sahibinin listesinde “Kurulum hatası · yeniden dene” görünür. `/api/spaces/:id/reconcile` deterministik mount adını bulur veya oluşturur, grup/kotayı yeniden uygular ve sonucu audit'e yazar.
- **Stale arşiv işi:** worker 30 dakikadan eski `PROCESSING` işini tekrar kuyruğa alır; hazır paket 7 gün sonra temizlenir.
- **Stale upload:** istemci IndexedDB metadata'sından kullanıcıya ait oturumu duraklatılmış olarak yükler; aynı dosya adı/boyut/değiştirilme zamanı doğrulanmadan devam etmez.

## Release/no-release kapısı

`/readyz`, production dependency audit'i, lint, TypeScript, build, unit, SSR, integration, gerçek tarayıcı rol matrisi, erişilebilirlik ve responsive kontrolleri yeşil değilse release kararı verilmez. Kalan upstream build-tool riski release notunda açıkça kabul edilmeden production-ready sonucu yazılmaz.
