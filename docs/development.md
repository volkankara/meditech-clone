# Yerel Geliştirme

## Gereksinimler

- Node.js 22+
- Docker Engine + Compose v2
- En az 8 GB boş disk

## Başlangıç

1. `.env.example` dosyasını `.env` olarak kopyalayın ve yalnız yerel değerleri girin.
2. `docker compose up -d postgres nextcloud-db nextcloud` çalıştırın.
3. Nextcloud ilk kurulumu tamamlandıktan sonra Group Folders uygulamasını etkinleştirin ve `fileportal-service` hesabı/app password oluşturun.
4. `npm install`, `npm run processors:prepare`, `npm run db:migrate`, `npm run dev:api`, `npm run start:dms-worker` ve `npm run dev` komutlarını ayrı süreçlerde çalıştırın. `processors:prepare` tarayıcı ve sunucu OCR/PDF motorlarını `public/processors` altına hazırlar; dil verileri için bir kez internet erişimi gerekir. API ve worker'a aynı veritabanı/depolama ortam ayarları sağlanmalıdır.

## Docker'sız yerel doğrulama yığını

`npm run stack:local`, gömülü bir PostgreSQL kümesi (`embedded-postgres`, veri dizini projenin git tarafından izlenmeyen `.local/postgres` klasörü; `FILEHUB_LOCAL_PG_DIR` ile başka bir yol verilebilir), Nextcloud'un portal tarafından kullanılan WebDAV/OCS yüzeyini taklit eden test çiftini (`tests/support/fake-nextcloud.ts`, durumu `.local/fake-nextcloud-state.json` içinde saklar), migration'ları, `admin` yöneticisini, yerel personaları, Fastify API'yi ve vinext geliştirme sunucusunu tek komutla ayağa kaldırır. Yığının tek bir test yöneticisi vardır; her açılışta yeni hesap açılmaz, aynı hesap upsert edilir. Kullanıcı adı ve parola sırasıyla `SYSTEM_ADMIN_TEST_USERNAME` / `SYSTEM_ADMIN_TEST_PASSWORD` ortam değişkenlerinden, yoksa git tarafından izlenmeyen `.local/stack.config.json` dosyasındaki `adminUsername` / `adminPassword` alanlarından, o da yoksa `admin` / `LocalAdmin!2026Start` varsayılanından gelir. Aynı bilgiler API'ye `DEV_LOGIN_HINT_USERNAME` / `DEV_LOGIN_HINT_PASSWORD` olarak iletilir: giriş ekranı bunları "Yerel test yöneticisi" kutusunda gösterir ve "Test yöneticisiyle oturum aç" düğmesi alanları doldurup girişi yapar. İlgili uç nokta (`GET /api/auth/dev-login-hint`) yalnız `NODE_ENV` production dışındayken yanıt verir; üretimde bu değişkenler tanımlı olsa bile yok sayılır. `--no-web` yalnız API'yi, `--reset` sıfır veritabanını başlatır. Bu yığın yalnız geliştirme ve test içindir; Nextcloud test çifti üretim Nextcloud'un yerine geçmez.

Yerel yığın DMS zararlı içerik kapısını `DMS_MALWARE_SCANNER_MODE=development` ile açar; bu mod yalnız EICAR regresyonu içindir ve production config tarafından reddedilir. Üretimde `DMS_MALWARE_SCANNER_MODE=clamav` ile `DMS_CLAMAV_HOST`, `DMS_CLAMAV_PORT` ve `DMS_CLAMAV_TIMEOUT_MS` tanımlanmalıdır. Mod `disabled` ise uygulama açılır fakat bütün yeni DMS dosya yüklemeleri güvenli biçimde 503 ile reddedilir.

Playwright'ın kilitli Chromium paketi yerelde indirilemiyorsa, kontrollü bir Chromium tabanlı executable açıkça verilebilir: `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH='/Applications/Opera.app/Contents/MacOS/Opera' npm run test:e2e`. CI'da bu değişken kullanılmadan Playwright'ın kendi Chromium paketi kurulmalıdır.

`npm run test:local`, aynı yığını sıfırdan kurup önce entegrasyon testlerini (`tests/integration`), ardından Playwright uçtan uca testlerini (`tests/e2e`) koşturur ve yığını kapatır. `--skip-e2e` / `--skip-integration` ile aşamalar atlanabilir, `--keep` mevcut yerel veriyi korur. Playwright tarayıcısı için bir kez `npx playwright install chromium` gerekir. `npm run test:e2e` yığın çalışıyorsa doğrudan ona bağlanır, çalışmıyorsa `scripts/local-stack.mjs` ile kendisi başlatır. Uçtan uca testler her sayfada konsol hatası ve işlenmemiş istisna olmadığını da doğrular.

Başlatıcı PostgreSQL, API, test Nextcloud ve portal portlarının boş olduğunu veritabanını sıfırlamadan önce denetler. Dolu portta mevcut süreç öldürülmez ve veri değiştirilmez; önce kendi yerel yığınınızı durdurun veya portları yapılandırın. API, test Nextcloud ve worker doğrudan Node/tsx importuyla başlar. Gömülü PostgreSQL ayrı bir alt süreçte çalışır: paketin exit hook'u portal/API kapanışı bitmeden ana başlatıcıyı sonlandıramaz. PostgreSQL en son durur. Başlatıcı SIGINT, SIGTERM ve SIGHUP işleyicilerini başlangıçtan önce kurar; tekrarlanan sinyaller aynı kapanış işlemini paylaşır. Migration/readiness sırasında iptal de başlatılmış süreçleri temizler.

POSIX süreçleri kendi process group'larına alınır; başlatıcı yalnız kendi başlattığı gruplara SIGTERM gönderir ve kapanış sekiz saniyede tamamlanmazsa SIGKILL uygular. Grup liderinin çıkması, hâlâ çalışan alt-alt süreç için bu yükseltmeyi iptal etmez. Windows mevcut `taskkill /T /F` yolunu kullanır. `npm run test:local-lifecycle`, geçici ve ayrı PostgreSQL/Nextcloud durum dosyaları ve portlarla altı gerçek CLI senaryosunu çalıştırır: hazır portalın çift SIGTERM ile kapanışı, SIGINT/SIGHUP, PostgreSQL ve Nextcloud başlangıç aşamalarında iptal ve yeniden açılış. Süreç kimlikleri/portların kapanması ve ilk açılışta yazılan DB işaretinin korunması doğrulanır. Bu operasyon testi POSIX için tanımlıdır; Windows'ta atlanır ve mevcut yerel kanıt macOS'tadır. Yakalanamayan kök SIGKILL veya host kaybında süreç temizliği garanti edilmez; backup/restore ve supervisor tatbikatının yerine geçmez.

Veri dizininde `PG_VERSION` yok fakat bilinmeyen dosyalar varsa başlatıcı bu dizini otomatik silmez; initdb hatası verir ve dosyaları korur. İzole testler sahte Nextcloud durumunu `FILEHUB_LOCAL_NEXTCLOUD_STATE_PATH` ile seçebilir; varsayılan `.local/fake-nextcloud-state.json` değişmez. Dolu port koruması ve kapanmayı reddeden child/grandchild için unit testleri vardır.

## Belge türleri ve dinamik alanlar

Sistem yöneticisi Belge Merkezi'ndeki **Belge türlerini yönet** düğmesiyle tür oluşturur ve alan şemasını değiştirir. `TEXT`, `LONG_TEXT`, `NUMBER`, `DATE`, `BOOLEAN`, `SELECT` ve `MULTI_SELECT` alanları; zorunluluk, metin uzunluğu, sayı sınırları ve seçim seçenekleri sunucuda doğrulanır. Bir şema en fazla 30 alan içerir. Alan anahtarları benzersiz küçük ASCII harf/sayı/alt çizgi dizileridir; tür adı oluşturulduktan sonra değişmez. Katalog yönetimi merkezi sistem yöneticisi yetkisini ve CSRF korumasını kullanır.

Her değişiklik yeni, veritabanı trigger'ıyla değiştirilemez bir `DocumentTypeSchema` sürümü açar. `Document` ve `DocumentVersion` şema kimliğini taşır; değerler belge JSONB alanında ve mevcut sürüm metadata snapshot'ında saklanır. Yeni belgeler güncel açık şemayı kullanır. Eski belgeler kendi şemalarıyla düzenlenebilir; **Güncel alan şemasına geç** işlemi yeni zorunlu alanları da doğrular. Geri alma eski şemayı ve değerleri geri getirir. Türün yeni kullanıma kapatılması mevcut belgeleri bozmaz. `Diğer` türü güvenli fallback için açık ve zorunlu dinamik alansız kalır.

Alanlar varsayılan olarak audit'te hassastır. Önceki veya yeni şemadan biri alanı hassas sayıyorsa değişen değerler redakte edilir; hassaslık kaldırılması eski gizli değeri audit'e açmaz. Dinamik değerler mevcut belge erişim politikasının içindedir ve otomatik içerik aramasına eklenmez. JSONB containment indeksi ve şemaya bağlı yetkili dinamik filtreler vardır; arama sınırları aşağıda açıklanır.

Belge Kabul'deki **Tür ve belge bilgileriyle yükle** aynı formu kullanır. Otomatik sınıflandırma zorunlu iş bilgilerini üretemez; eksik alanlı tür değişimi belgeyi taşımadan kontrol kuyruğunda bırakır. Elle yönlendirme de aynı doğrulamadan geçer. Belge detayından tür ve zorunlu bilgiler tamamlandıktan sonra yönlendirme yapılabilir.

`20261005150000_document_type_catalog` migration'ı dokuz varsayılan türü ve mevcut belge/snapshot tür adlarını boş v1 şemalarına bağlar; eski snapshot JSON'unu yeniden yazmaz. `document-type-migration.test.ts` bunu izole eski-veri fixture'ında doğrular. `document-types.test.ts` eşzamanlı yönetim, stale schema, kapatılan tür, erişim/audit, rollback ve zorunlu alanlı yönlendirmeyi; `document-types.spec.ts` yönetim, yükleme, şema yükseltmesi ve kabul yönlendirmesini doğrular. Bunlar gerçek production verisinde migration tatbikatının yerine geçmez.

## Belge Merkezi arama ve sayfalama

`GET /api/dms/documents` ve `/api/dms/stats` mevcut RBAC/ABAC Subject'ını SQL koşullarına çevirir; ayrı rol veya erişim kaydı tutmaz. Görünürlük, DENY, kapsam, hiyerarşi, gizlilik, eski alan bitleri ve aktif belge grant'leri veritabanında değerlendirilir. Aynı repeatable-read transaction içinde count, cursor anchor ve en fazla 30 belge alınır. Snippet yalnız dönen mevcut READY/CLEAN sürümlerden ve en fazla 240 karakterdir. Production içerik araması `clamav-clamd` kanıtı ister; eski, karantina veya development scanner sürümü arama/snippet kaynağı olmaz.

Serbest `q` en fazla 200 karakterdir. Metadata için bütün kelimeler, içerik için bütün ifade eşleşir; `%`, `_` ve ters bölü literal karakterdir. Sahip/departman adı da aranır. `owner`, `department`, `project`, `company`, `tags`, `confidentiality`, `dateFrom/dateTo` ve `expiryFrom/expiryTo` ayrı filtrelerdir. Dinamik filtre `typeSchema=<UUID>&metadata=<URL-encoded JSON>` ister; yedi alan türü kendi immutable şemasına göre doğrulanır. `0` ve `false` gerçek filtre değeridir. Çoklu seçim JSONB containment ile seçilen değerlerin tümünü gerektirir. Eski şema filtresi güncel şemaya sessizce dönüştürülmez; hassas değerler serbest arama indeksine alınmaz. Merkez'deki **Gelişmiş arama filtreleri**, seçilen türün güncel şemasını açıkça pinler; API tarihsel şemaları da kabul eder. API logger bütün DMS/admin-DMS query değerlerini `[REDACTED]` ile değiştirir; routing gerçek URL ve sorguyu kullanır. Bu davranış gerçek Fastify request loguyla unit testinde doğrulanır. Reverse proxy/APM log gizliliği ayrıca yapılandırılmalıdır.

Yanıttaki `nextCursor`, sonraki isteğin `after` parametresidir; `page` UI sayfa etiketi için korunur. Cursor kullanıcı ve bütün filtrelerle eşleşmelidir. Her istekte yetki tekrar değerlendirilir. Anchor artık görünmüyor/filtreyle eşleşmiyorsa `404`, güncelleme zamanı değiştiyse `409 DOCUMENT_CURSOR_CHANGED`, kullanıcı/filtre/format uyuşmuyorsa `400 DOCUMENT_CURSOR_INVALID` döner. UI ilk sayfaya dönüp hata bildirir. Cursor, bütün gezinme boyunca dondurulmuş snapshot değildir: arada güncellenen başka belgeler sıralamada yer değiştirebilir. Eski sayfa-numarası istemcileri offset ile çalışır; derin gezinmede cursor kullanılmalıdır.

`20261005180000_document_search_indexes` migration'ı belge/snapshot/sayfa metnini değiştirmeden trigram ve sıralama indekslerini kurar. [PostgreSQL pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html) literal alt dize aramasını indekslemek için kullanılır; search dalları SQL'de birleştirilir ve sonuçların yetkisi aynı sorguda daraltılır. `document-search-migration.test.ts` eski veri korumasını, `document-search.test.ts` 117 Subject varyantında politika eşleşmesini, 100k kayıt üzerinde tam count/stats, içerik güven sınırı, şemalı filtreler, cursor ve doğal indeks planını doğrular. İki servis araması için yerel regresyon eşiği ayrı ayrı beş saniyedir; production SLA değildir. `document-search.spec.ts`, gerçek HTTP yüklemeleriyle üç sayfa, geri gezinme, filtre sıfırlama ve boolean/sayı filtrelerini tarayıcıda doğrular.

Belge Kabul ve bekleyen işler de aynı SQL yetki projeksiyonunu kullanır. `GET /api/dms/intake/:id?paged=1` ve `GET /api/dms/jobs?paged=1` yanıtları `total`, `page`, `pages`, `nextCursor` ve sırasıyla `documents`/`jobs` içerir. Yeni arayüzler 30 kayıt alır. `paged=1` göndermeyen eski kabul istemcileri en fazla 100 belgeli mevcut envelope'u, eski iş istemcileri en fazla 100 elemanlı diziyi alır; `page` ile devam edebilirler. Kabul alanının mevcut dosya/alan erişim kontrolü korunur; yalnız belgeye verilen grant alanın kurallarına erişim açmaz.

Kuyruklar `createdAt,id` artan sırasıyla FIFO gezinir. Cursor kullanıcıya, kuyruk türüne, alana, `q` filtresine ve sayfa boyutuna bağlıdır. Farklı bağlamda `400`, artık görünmeyen, taşınmış veya tamamlanmış anchor için `404` döner. Sayfa numarası offset uyumluluğu korunur. Arama tüm yetkili kayıtları daraltır; UI ilk sayfaya dönüp cursor geçmişini sıfırlar. İş özeti storage path, lease token veya belge içeriği döndürmez; edit DENY, kapalı alan, aktif lease ve INFECTED sürüm yeniden işleme seçeneğini kapatır. Gerçek yazım endpoint'i işlem anında yetkiyi tekrar kontrol eder.

`20261005190000_document_queue_indexes` belge/iş FIFO indekslerini kurar; eski veri testi belge ve iş kayıtlarının değişmediğini doğrular. 100k belge fixture'ındaki 50k kabul kaydı ve 4.002 bekleyen iş, eksiksiz toplamlar ve eşit timestamp'larda tekrarsız cursor gezinmesiyle test edilir. Kuyruk çoklu sorgu paketi için yerel regresyon bütçesi beş saniyedir. `document-queues.test.ts` HTTP uyumluluğu, query sınırları, gizlilik, silinme/üyelik iptali ve cursor bağlamını; `intake-pagination.spec.ts` ilk sayfanın dışındaki aramayı ve geri gezinmeyi; `document-search.spec.ts` iş kuyruğunun üç sayfasını doğrular. Gmail'in geliştirme modundaki tarayıcı işleme adımı ilk kabul sayfasını taramak yerine o alımın döndürdüğü belge kimliklerini işler; sunucu modunda kalıcı worker kullanılır. Gmail alım zamanlayıcısının sunucuya taşınması ayrı açık iştir.

İlişki listelerinin kayıt başına guard çağrıları DMS-P1-04 kapsamında açık kalır. Yerel ölçek kanıtı eşzamanlı production yükü veya gerçek veri kopyası kabulü olarak yorumlanmamalıdır.

## JSON envanter aktarımı

`GET /api/dms/export`, `buray-file-hub-document-manifest-v1` biçimini ve `spaces/documents/versions` dizilerini korur. Belge metadata'sı ve sürüm snapshot'ları değiştirilmez; tarih alanları UTC ISO string, sürüm boyutları string olarak kalır. Storage path, metin sayfaları ve worker tokenları dışa verilmez. Eski 5.000 aday sınırı kaldırılmıştır; doğrudan belge grant'leri ve kapalı alanlardaki yetkili okumalar merkezi SQL politikasıyla aynı şekilde değerlendirilir.

Hazırlık repeatable-read transaction içinde yetkili belge kimliklerini ve güvenlik bağlamını indeksli geçici tabloda bir kez belirler. Belgeler/sürümler en fazla 25 satırlık batch'lerle alınır ve özel bir geçici JSON dosyasına yazılır; bütün JSON API belleğinde toplanmaz. Geçici tablo `ON COMMIT DROP` kullanır ve rollback'te de kalmaz. Hazırlık bittiğinde oturum yeniden çözülür; ayrı taze policy snapshot'ındaki kimlik/güvenlik bağlamı özeti ilkine uymuyorsa `409 DOCUMENT_EXPORT_CHANGED` döner. Yeni belge, erişim iptali, gizlilik veya alan değişikliği bu nedenle yeniden export gerektirebilir. İndirilen dosya hazırlık anının tutarlı snapshot'ıdır; aktarım başladıktan sonra gönderilmiş veri geri alınamaz.

Audit kaydı dosya gönderilmeden önce zorunlu olarak yazılır. `DOCUMENT_MANIFEST_EXPORTED` içindeki `phase: PREPARED`, tamamlanmış yetkili envanter hazırlığını ifade eder; istemcinin dosyanın tamamını aldığını iddia etmez. Sonrasında [Fastify stream yanıtı](https://fastify.dev/docs/latest/Reference/Reply/#streams) 64 KiB parçalarla dosyayı aktarır. Yavaş istemci bu aşamada DB transaction'ı veya bağlantısı tutmaz.

API instance'ı en fazla iki eşzamanlı export'a, kullanıcı başına bir export'a izin verir (`429 DOCUMENT_EXPORT_BUSY`). Satır boyutu 128 KiB, dosya boyutu 512 MiB, her DB transaction 60 saniye, SQL statement 15 saniye ve isteğin toplam ömrü beş dakikayla sınırlıdır. Boyut sınırı `413 DOCUMENT_EXPORT_TOO_LARGE` üretir; sessizce eksik bir manifest döndürülmez. Geçici diskte yaklaşık her MiB'de en az 64 MiB boş alan kontrol edilir; yetersizlik `507 DOCUMENT_EXPORT_DISK_FULL` üretir. Bu kaynak sınırları üretim kapasite planlamasının yerine geçmez.

POSIX'te geçici klasör `0700`, dosya `0600` olur. Tamamlanma, hata, istemci iptali ve uygulama kapanışı dosyayı kaldırır. [Fastify preClose](https://fastify.dev/docs/latest/Reference/Hooks/#preclose), HTTP drain'den önce aktif export'ları iptal eder. SIGKILL sonrasında yeniden API açılışı yalnız aynı UID'ye ait, işaretli ve ölü PID'li manifest klasörlerini temizler; canlı süreçler, symlink ve işaretsiz klasörler silinmez. Windows ACL ve crash cleanup kabulü bu POSIX kanıtından çıkarılamaz.

`document-manifest-file.test.ts` özel izinleri, UTF-8, boyut/iptal ve gerçek child SIGKILL sonrası temizlik sınırını; `document-manifest.test.ts` doğrudan grant, DENY/expiry, gizlilik değişimi, snapshot, HTTP uyumu, oversize ve gerçek DB audit arızasını doğrular. `document-search.test.ts` 100k fixture içindeki 50k belge/4.002 sürümün eksiksiz export'unu ayrı, heap sınırlı süreçte ölçer; QA JSON parse bu ölçüme dahil değildir. Test ayrıca gerçek yavaş HTTP istemcisine `429`, DB transaction'ının serbest kalması, hazırlık/aktarım iptali ve yavaş aktarım sırasında kapanış temizliğini doğrular. Yerel kabul bütçesi hazırlık+taze kontrol için 60 saniye, heap artışı 96 MiB ve RSS artışı 192 MiB'dir; production SLA değildir. Tarayıcı export regresyonu Envanteri indir bağlantısını tıklar, download dosyasının adını ve gerçek v1 JSON içeriğini doğrular.

## Merkezi belge kodları

Sistem yöneticisi Belge Merkezi'ndeki **Belge kodlarını yönet** düğmesiyle kurum varsayılanını revize eder veya türe bağlı şema oluşturur. Sabit metin, tür eşlemesi, departman eşlemesi, UTC yılı ve sıra segmentleri yönetilebilir; tam bir sıra segmenti zorunludur. En fazla sekiz segment, 80 karakter numara ve 12 basamak sıra desteklenir. Varsayılan seed `BRY-YYYY-000001` biçimidir; kod üretimi bu biçime hard-code edilmez. Departman segmenti iş sınıflandırmasıdır, erişim yetkisi vermez.

PostgreSQL transaction içindeki sayaç ve numara rezervasyonu belge/sürüm/audit yazımıyla birlikte commit edilir. Aynı render edilmiş segment bağlamı şema sürümünden, alan kimliğinden ve sıfır doldurma genişliğinden bağımsız aynı sayacı paylaşır. `startAt` başlangıç alt sınırını yükseltir, mevcut sayacı geriye almaz; genişlik sayıyı kesmez. Aynı yükleme kimliğiyle tekrar deneme numara tüketmez; başarısız kota/yazım transaction'ı sayaç ve rezervasyonu geri alır. Bir numara elle değiştirilse veya belge daha sonra silinse bile rezervasyonu korunur; yeni numaralar kurum genelinde benzersizdir.

Manuel kod politikası `ALLOW`, `ADMIN_ONLY` veya `DISALLOW` olabilir; ayrıca gerekçe zorunlu tutulabilir. Sistem yöneticiliği özel belgeye yazma yetkisi yerine geçmez. Her şema revizyonu immutable `DocumentCodeSchema` kaydı açar; belge ve sürüm kod şemasını pinler. Güncel tür/departman/şema değişikliği mevcut numarayı sessizce değiştirmez. Yetkili sürüm geri alma aynı belgeye önceden verilen numarayı ve pinini geri getirebilir. Formun beklediği şema eskimişse yeni yükleme `409` döndürür.

`20261005160000_document_code_schemas` mevcut belge ve geçmiş sürüm numaralarını rezervasyon defterine aktarır; belge numarasını veya geçmiş JSON'u yeniden yazmaz. Eski alanlar arası yinelenen numaralar korunur ve defterde belirsiz sahiplik olarak işaretlenir; yeni belgeye atanamaz. Art arda 100 rezerve numara ile karşılaşan otomatik üretim kapalı-başarısız olur; yönetici başlangıç alt sınırını veya prefix'i bilinçli olarak değiştirir. Sıra üst sınırı dolduğunda otomatik numara üretimi durur.

Kod unit testleri segment sınırlarını ve manuel politikayı; izole migration testi eski yinelenen numaraları; entegrasyon testi iki alanda 20 eşzamanlı yüklemeyi, idempotency/kota rollback'ini, immutable kayıtları, revision yarışını, manuel gerekçeyi, geçmişe dönüşü ve sayaç devamlılığını kapsar. İki E2E senaryosu yönetim, tür bazlı kabul yüklemesi ve zorunlu manuel gerekçeyi doğrular.

## Belge ilişkileri

Belge Merkezi ve Belge Kabul aynı detay modalındaki **İlişkiler** sekmesini kullanır. `CONTAINS` (İçerir / Üst belgesi), `REFERENCES` (Atıfta bulunur / Atıf yapan belge), `SUPERSEDES` (Yerine geçer / Yerini alan belge) yönlüdür; `RELATED` (İlgili belge) çift yönlüdür. İlgili belge düğmesi hedefin aynı detay ekranını açar. İlişki başka belgeye erişim yetkisi kazandırmaz.

Ekleme ve kaldırma iki uçta da mevcut `document.edit` iznine bağlı `manage_relations` işleminden geçer. Taslak, iade, ret, revizyon ve onaylı durumlar uygundur; bekleyen iş akışı, iptal, arşiv, kapalı alan veya saklama kilidi değişikliği engeller. Onaylı belgede ilişki kurmak dosyayı, metadata snapshot'ını, yayınlanan sürümü veya belge revision'ını değiştirmez. Oluşturma isteğindeki kaynak/hedef belge revision'ları eskimişse `409 DOCUMENT_CHANGED` döner. Sistem yöneticiliği özel belgeye erişim yerine geçmez; DENY, gizlilik, kapsam, vekalet ve belge grant'i aynı merkezi motordan değerlendirilir.

Hiyerarşi ve yerine-geçme bağlantıları birlikte döngüsüz bir grafik oluşturur. Kendine bağlantı reddedilir; aynı uçlar ve aynı tür için yalnız bir aktif ilişki vardır. Çift yönlü bağlantıda uçlar UUID sırasıyla normalize edilir; ters taraftan aynı bağlantıyı eklemek duplicate sayılır. Atıf ve ilgili-belge bağlarında döngü yasak değildir. Yazımlar transaction advisory lock'u ve sabit sıradaki belge/alan kilitleriyle korunur. Yetki sorguları aynı transaction bağlantısını kullanır; küçük havuzda kilit tutarken ek bağlantı beklemez.

Liste 30, aday araması 20 görünür kayıtlık cursor sayfaları döndürür; arama en az iki karakter ister. Gizli/silinmiş hedef için satır, placeholder, toplam sayı veya cursor üretilmez. Liste cursor'ı görünür bir ilişkiyi; aday cursor'ı yetkili bir belgeyi göstermelidir, aksi halde `404` döner. Büyük aday evreninde ABAC henüz kayıt bazında çalışır; 100k ölçek kabulü ve SQL aday daraltması arama fazında açıktır.

Kaldırma yalnız `removedAt`/`removedById` yazar. Uçlar, tür ve oluşturma kaydı sonradan değiştirilemez; DB trigger'ı fiziksel ilişki silmesini ve kaldırılmış kaydı yeniden açmayı reddeder. Aynı bağlantıyı yeniden kurmak yeni satır açar. İki belgenin audit olayı aynı transaction'da yazılır; diğer ucun kimliği, başlığı, numarası veya ilişki kimliği metadata'ya otomatik eklenmez. Sonradan hedefe erişimini kaybeden kişi görünür belgenin etkinliğinden hedef bilgilerini okuyamaz.

`20261005170000_document_relations` yalnız boş ilişki tablosunu, indeksleri, FK/constraint ve history/cycle trigger'larını ekler; eski belge veya sürüm snapshot'ını değiştirmez. İzole eski-veri migration testi bunu doğrular. Entegrasyon paketi iki uç yetkisini, DENY/CSRF/state/hold engellerini, ters yönde duplicate ve döngü yarışlarını, gizli cursor/sayfalama, audit minimizasyonu, kaldırma/yeniden ekleme ve iki bağlantılı havuzda 20 paralel yazımı kapsar. İki E2E senaryosu hiyerarşi yönetimini, ters bağlantıdan gezinmeyi ve salt okunur/gizli hedef davranışını kanıtlar.

## Kalıcı belge işleme

`npm run stack:local` API'den ayrı DMS worker'ını da açar. Tarayıcı yalnız dosyayı yükler; sunucu dosyanın SHA-256 ve boyutunu doğrular, yeniden zararlı içerik taraması yapar ve temiz içerikten metin çıkarır. Belge Merkezi ve Belge Kabul sonuçları beş saniyede bir yeniler. Kabul sınıflandırma/yönlendirme olayı metinle aynı transaction'da `DmsOutbox`'a yazılır; sekme veya API kapansa da worker teslimata devam eder. Gmail'den yeni iletileri alma zamanlayıcısı henüz bu worker'a taşınmamıştır.

`DMS_SERVER_PROCESSING_ENABLED=true`, `DMS_PROCESSING_TIMEOUT_MS=300000`, `DMS_PROCESSING_MAX_ATTEMPTS=3`, `DMS_OCR_LANGUAGE_PATH=public/processors/lang` varsayılan işletim ayarlarıdır. Production modunda sunucu işleme zorunludur; tarayıcıdan metin işleme ve yükleme öncesi içerik önerisi kabul edilmez. Geliştirme dışında `development-eicar` tarama kanıtı güvenilir kabul edilmez.

Worker lease'i 60 saniyedir ve 15 saniyede bir yenilenir. Süresi dolan iş başka süreççe alınabilir; yeni lease token'ı eski sürecin sonucu kaydetmesini engeller. Geçici hata 2/4 saniyeden başlayan, 300 saniyeyle sınırlı tekrar beklemesine; deneme sınırı veya zararlı içerik/bütünlük hatası kalıcı hata kuyruğuna gider. Kapalı kabul alanının yönlendirme olayı sessizce atılmaz; tekrar denenir ve sınır dolarsa hata kuyruğunda kalır. Yetkili kullanıcı işleme ekranından dosyanın işini yeniden kuyruğa alabilir; `INFECTED` dosya yeniden işlenmez.

Metin çıkarımı ayrı child process'te çalışır; DB/Gmail/OpenAI/Nextcloud secret ortam değişkenlerini almaz. V8 heap sınırı 512 MiB, toplam işlem süresi yukarıdaki ayar ve sayfa/metin boyutu sınırları uygulanır. Bu bir OS sandbox veya toplam native RSS limiti değildir; cgroup/container izolasyonu ve upload eşzamanlılık/RSS ölçümü audit'te açık kalır.

Doğrulama:

```bash
npm run test:local -- --skip-e2e
npm run test:local -- --server-processing --skip-integration
npm run test:local-lifecycle
npm run check:local
```

İlk komut gerçek PostgreSQL üzerinde iki süreçte claim, SIGKILL sonrası lease kurtarma, eski token reddi, UTC dışı saat dilimi, retry, indirme timeout'u, checksum/EICAR ve kalıcı yönlendirme senaryolarını test eder. `document-process-restart.test.ts` gerçek HTTP yüklemesinden sonra API'yi durdurur; dosya indirmesinde bekleyen gerçek DMS worker'ını SIGKILL ile düşürür. Test, 60 saniyelik lease'in süresini DB'de ileri alarak hızlandırır; production lease ayarını değiştirmez. Yeni worker aynı işi ikinci denemede tamamlar; API'nin yeniden açılışında aynı oturum, arama, orijinal dosya baytları, tek sürüm/iş/audit ve tekrar yükleme idempotency'si doğrulanır. API'nin SIGINT/SIGTERM/SIGHUP kapanışları ve son erişim reddinin audit'i de kapsanır.

İkinci komut gerçek worker ile yükleyen sayfa kapandıktan sonra arama ve departman yönlendirmesini kanıtlar. Üçüncü komut izole yerel CLI kapanış/başlangıç iptalini doğrular. `check:local` lint, TypeScript, Prisma, production dependency audit, unit/build/SSR, bu operasyon testi, tam legacy regresyon ve sunucu-worker E2E kapılarını sırasıyla çalıştırır; yerel test veritabanını sıfırlar. `.github/workflows/validation.yml` aynı komutu kilitli Playwright Chromium ile çalıştırmak üzere tanımlanmıştır; CI'da henüz çalıştırıldığı iddia edilmez. Gerçek Nextcloud/ClamAV, uzun kabul yönlendirmesinde lease/telafi ve backup/restore kanıtları açıktır.

Mevcut tarayıcı işleme regresyonları `test:local` varsayılanında ve bağımsız `test:e2e` bootstrap'ında legacy modla çalışır. Geliştirmede bu modu elle açmak için `npm run stack:local -- --browser-processing` kullanılabilir. `--server-processing` ile legacy entegrasyonları birlikte koşturmayın; bu testler istemci işleme API'sinin açık olmasını bekler.

## Yerel persona ve yetki testleri

`npm run seed:local` komutu 10 çalışan hesabını, 8 ortak alanı ve rol/üyelik matrisini idempotent biçimde oluşturur. Komutun yazdığı `.local/test-persona-credentials.json` dosyası yalnız yerel test içindir, `0600` iznine sahiptir ve Git tarafından yok sayılır.

`npm run seed:departments` komutu, sistem yöneticisine ait ve `department` alanı dolu her ortak alana beş ünvanlı test kullanıcısı bağlar: müdür (MANAGER), sorumlu (REVIEWER), iki uzman (EDITOR) ve asistan (CONTRIBUTOR). Kullanıcı adları `<departman>.<ünvan>` biçimindedir (örneğin `hukuk.mudur`, `insan-kaynaklari.uzman1`), her kullanıcı yalnız kendi departman alanına üyedir ve belge onay akışı bu hiyerarşiyle denenebilir: asistan yükler, uzman düzenleyip onaya gönderir, sorumlu ile müdür onaylar veya reddeder. Komut alan oluşturmaz; departman alanı yoksa uyarıp çıkar. `npm run stack:local` bu adımı persona seed'inden sonra kendisi çalıştırır. Parolalar `.local/department-user-credentials.json` dosyasında `0600` izniyle tutulur; mevcut hesapların parolasına dokunulmaz, dosyada kaydı olmayan hesap için yeni parola üretilip hesaba yazılır. Komut her departman kullanıcısı için kişisel alan da açar (departmanı kuran sistem yöneticisi bu alanlara salt okunur denetim üyesi olarak eklenir) ve `npm run stack:local` bu kimlikleri `DEV_LOGIN_HINT_USERS` ile API'ye ileterek giriş ekranındaki yerel test kutusunda departmana göre gruplanmış bir listede gösterir.
Seed her ünvana karşılık gelen birim rolünü de atar (asistan → ASISTAN, sorumlu → SORUMLU, uzman → UZMAN, müdür → MUDUR); belge yetkileri bu atamalardan, dosya erişimi alan üyeliğinden gelir. Roller, atamalar, istisnalar, vekalet ve iş akışları sistem yöneticisinin "Roller ve Yetkiler" ekranından yönetilir; tasarım ve kurallar için [docs/authorization.md](authorization.md).

Çalışan yerel PostgreSQL ve Nextcloud servislerine karşı entegrasyon matrisini çalıştırmak için:

```bash
SYSTEM_ADMIN_TEST_PASSWORD='yerel-admin-parolası' npm run test:integration
```

Yönetici kullanıcı adı `admin` değilse `SYSTEM_ADMIN_TEST_USERNAME` de verilmelidir; `npm run test:local` bu iki değeri yığın ayarlarından kendisi geçirir.

Test; 10 hesabın gerçek parola girişini, alan görünümünü, owner-only üye yönetimini, sahiplik devrini, sistem yöneticisi görev ayrılığını, güvenli parola sıfırlamayı ve güvenli kullanıcı silmeyi doğrular. `tests/integration/document-lifecycle.test.ts` ise Belge Merkezi akışını (yükleme, Nextcloud'a yazım, metin işleme, arama, onay, sürümleme, arşiv, sistem klasörü koruması ve envanter) gerçek PostgreSQL + Nextcloud üzerinde doğrular. Bu geliştirme akışında deploy yapılmaz.

`NEXTCLOUD_SERVICE_GROUP` ile tanımlanan servis grubu Nextcloud üzerinde oluşturulmalı ve `fileportal-service` hesabı bu gruba eklenmelidir. Portal yeni Team Folder oluşturduğunda bu grubu tam dosya yetkisiyle otomatik bağlar. Yönetim çağrıları için üretimde servis hesabından ayrı bir `NEXTCLOUD_ADMIN_USER` ve app password kullanın.

Repository gerçek secret içermez. Geliştirme verisi üretimden kopyalanmamalıdır. Büyük upload testleri fixture üretip gerçekten WebDAV chunk yolundan gitmelidir.

## Migration ve seed dosyalarında zaman damgaları

Prisma `DateTime` alanları `timestamp(3) without time zone` olarak saklanır ve Prisma bu değerleri UTC kabul eder. Ham SQL ile (migration, seed) zaman yazarken `CURRENT_TIMESTAMP` / `now()` yerine `timezone('utc', now())` kullanın; aksi halde sunucu saat dilimi UTC değilse (gömülü PostgreSQL `Europe/Istanbul` ile çalışır) değerler yerel duvar saatiyle yazılır ve örneğin rol atamaları saat farkı kadar ileri tarihli, yani etkisiz kalır. `20260914130500_role_assignment_valid_from_utc` migration'ı bu şekilde yazılmış eski kayıtları UTC "şimdi" değerine çeker.
