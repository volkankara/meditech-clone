# Ubuntu 22.04 Production Dağıtımı

## Servis ve port planı

| Bileşen | Kullanıcı | Dinleme |
|---|---|---|
| Nginx | `www-data` | `0.0.0.0:80/443` |
| Portal API | `filehub` | `127.0.0.1:4100` |
| Portal frontend (SSR) | `filehub` | `127.0.0.1:4200` |
| Nextcloud PHP-FPM | `nextcloud`/`www-data` | Unix socket |
| Portal PostgreSQL | `postgres` | Unix socket / localhost |
| DMS worker | `filehub` | Ağ portu açmaz; PostgreSQL job/outbox kuyruğu |
| Nextcloud PostgreSQL | `postgres` | Unix socket / localhost |

`filehub` kullanıcısının shell erişimi deployment ihtiyacına göre sınırlanır. `/opt/filehub`, `/etc/filehub/filehub.env` ve log dizinleri bu kullanıcı/gruba aittir. Nextcloud kodu ve data dizini ayrı servis kullanıcısına aittir; `filehub` bu dizinlerde izin sahibi değildir.

## Dağıtım sırası

Bu bölüm yeni kurulum şablonudur. Mevcut canlı sunucuda yeni veritabanı/Nextcloud kurmak veya var olan kurulumu bu yollarla değiştirmek için kullanılmaz. Mevcut sürüm güncellemesi aşağıdaki ayrı kabul sürecini izler.

1. Ayrı PostgreSQL database ve rollerini oluşturun.
2. Nextcloud'u resmi tarball/container yaklaşımıyla kurun; data dizinini web root dışına taşıyın.
3. Group Folders ve gerekli çekirdek uygulamaları etkinleştirin.
4. Portal release'ini `/opt/filehub/releases/<sha>` altına alın, env dosyasını symlink ile bağlayın.
5. `npm ci`, `npm run processors:prepare` (sunucu/tarayıcı OCR dil verileri için tek seferlik dış erişim veya önceden hazırlanmış `public/processors` kopyası), `npm run db:generate`, `npm run db:deploy`, `npm run build:api` ve `npm run build` çalıştırın. Bu release'in API/worker'ı `tsx`, SSR başlatıcısı `vinext` kullanır; `npm ci --omit=dev` veya sonradan prune bu runtime'ları kaldırır ve kullanılmamalıdır. Tam dependency envanterini audit edin; yalnız `npm audit --omit=dev` bu kurulumun bütün runtime riskini kapsamaz.
6. PM2 ecosystem dosyasıyla SSR portalı, API'yi ve ayrı DMS worker'ını `filehub` kullanıcısı altında başlatın. Üç süreç Node `--env-file` ile `/etc/filehub/filehub.env` ayarlarını okur; environment dosyasında `NODE_ENV=production` ve gerçek ClamAV bağlantısı olmalıdır. Portal statik export varsayılmaz; `node scripts/start-portal.mjs --hostname 127.0.0.1 --port 4200` ile yalnız build çıktısından çalışır ve Nginx bu porta bağlanır. Başlatıcı `.env` dosyalarını kendiliğinden okumaz; ayarlar PM2'nin `--env-file` seçeneği veya process environment ile verilmelidir. `/opt/filehub/logs` servis kullanıcısına ait olmalıdır. Bu doküman dağıtım talimatıdır; mevcut geliştirme çalışmasında deploy yapılmaz.
7. Nginx konfigürasyonunu test edip reload edin.
8. `/healthz`, `/readyz`, login, 10 MiB test upload ve download smoke testlerini çalıştırın.

Rollback kod release symlink'ini önceki SHA'ya döndürür. Veritabanı migration rollback'i otomatik varsayılmaz; expand/contract migration uygulanır.

## Mevcut canlı sürümü veri koruyarak güncelleme

Bu çalışma kapsamında canlı deploy, migration veya restart yapılmaz. Güncellemeden önce aynı commit SHA'sı ayrı test ortamında kabul edilmelidir; yerel QA bu adımı ikame etmez.

1. Çalışan PM2 komutları, environment dosyasının konumu, portal/API artefact türü, aktif migration ledger'ı ve commitlenmemiş canlı kaynak değişikliklerini salt okunur olarak envanterleyin. Mevcut ERP bağlantısı ve secret yerinde korunur; kör `git pull`, reset veya env örneğiyle overwrite uygulanmaz.
2. Sağlayıcının tam imajını ayrı örneğe geri yükleyin. İzole örneği production ağından, gerçek bildirim/dış sağlayıcı çağrılarından ve gerçek kullanıcı trafiğinden ayırın. İmajın zamanı, dosya/veritabanı tutarlılığı ve geri dönüş süresi kanıtlanmalıdır.
3. Aynı release SHA, lockfile checksum'u ve migration dosyalarının checksum'larıyla bağımlılık kurulumu, Prisma generate, production build ve forward migration provası yapın. Eski uygulanmış ledger satırları/checksum'ları değiştirilmez; geçmiş özel hesap trigger/function/constraint'leri korunur. Kullanıcı, rol, ERP eşlemesi, kota, oturum ve dosya envanterlerini önce/sonra karşılaştırın. Seed, hesap/quota sync ve log purge script'leri yayın adımı değildir.
4. Gerçek Nextcloud ve ClamAV ile sentetik dosyalarda CLEAN/EICAR/servis-hatası, yükleme/indirme/taşıma/ZIP, güçlü ETag/koşullu istek, kota ve crash/recovery kabulünü çalıştırın. ERP/step-up, HTTPS/origin/cookie, merkezi DMS yetkileri ve özel hesap uyumluluğunu aynı SHA üzerinde doğrulayın. Eski kanıtsız ZIP'lerin yeniden oluşturma gereğini duyurun.
5. Yeni üç süreçli runtime'ı ve Nginx/PM2 grace sürelerini izole ortamda doğrulayın. Eski standalone portal veya `dist-api` dosyaları yeni SSR/tsx release'iyle aynı artefact değildir; yalnız kaynak eşitliğine bakarak hazır sayılmaz.
6. Ayrı yayın onayından sonra bakım/kesim planı uygulanabilir. Eski release artefact'ları, PM2/Nginx tanımları ve kabul edilmiş tam imaj geri dönüş için korunmalıdır. Şema rollback'i otomatik değildir; eski kodun expand şemasıyla kabulü yoksa yalnız symlink çevirmek güvenli rollback sayılmaz. Kesim sonrası yeni yazımları eski imajın üstüne geri döndürmenin veri kaybı penceresi ayrıca yönetilmelidir.

Bu kontrol listesi yayın veya restore yapıldığına kanıt değildir. Açık bağımlılık riskinin yetkili kabulü ve gerçek servis/geri dönüş kanıtları olmadan production-ready kararı verilmez.

## Node üretim derlemesi ve tarayıcı güvenliği

`npm run build` varsayılan olarak native Node SSR üretir. `FILEHUB_BUILD_TARGET=cloudflare` yalnız açıkça seçilen alternatif derlemedir; PM2'ye Cloudflare derlemesi taşınmaz. Geliştirme profili mevcut adaptörünü korur. Portal her üretim yanıtında yeni nonce üretir; framework ve uygulama script'leri bu nonce ile çalışır. Üretim script politikasında `unsafe-inline` veya `unsafe-eval` yoktur. Yanıt cache'e alınmaz; development HMR istisnaları üretim güvenlik kabulü değildir. Zod tarayıcı validasyonu JIT kullanmaz. SSR testi nonce eşleşmesini, native Node HTTP/tarayıcı testi hydration ve enjekte edilmiş inline script reddini doğrular.

5 Ekim bağımlılık güncellemesi Vinext 1.0.1 ve uyumlu RSC 0.5.35 çiftini kullanır. `npm audit --omit=dev` sıfır bulgu verir; tam envanterde `braces` kaynaklı yedi high zincir kaydı kalmıştır. [Upstream advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm) yayımlanmış düzeltme olmadığını bildirir. Production portal başlatıcısı genel Vinext CLI yerine dışa açılmış `vinext/server/prod-server` API'sini kullanarak build/lint/config pluginlerini başlatma yolundan çıkarır. Tarayıcı güvenlik testi, etkilenen CommonJS glob paketleri yüklenirse hata veren test instrumentation altında HTTP SSR, asset yükleme ve hydration'ın çalıştığını doğrular. `npm run test:production-boundary` ayrıca gerçek API/worker başlangıcını, literal süslü parantezli dosya yollarında yükleme/indirme/ZIP akışını ve izole TEXT/DOCX/PDF/OCR girişlerini aynı test-only CJS korumasıyla doğrular; beş senaryo shell Node 26 ve paketlenmiş Node v24.19.0 üzerinde geçti. Önceki Node 22 etiketi binary sürümü kontrol edilmeden yazılmıştı ve düzeltilmiştir; bu koşular hedef sunucunun Node 22 kabulü değildir. Test başlatıcıları artık gerçek runtime sürümünü yazdırır. Bu komut yalnız projenin yerel test veritabanını ve Nextcloud test çiftini sıfırlar. Scanner INSTREAM protokol çiftidir; gerçek ClamAV motor kabulü değildir. Bu sınırlı runtime kanıtları build/lint zincirinin açığını gidermez, bütün ESM yükleme yollarını veya request yüzeylerini kanıtlamaz; package taraması yine yedi high bildirir. Build/CI ortamı güvenilmeyen kaynak veya glob kalıbı çalıştırmamalıdır. `npm audit fix --force` ile framework downgrade yapılmaz. Tam envanter riski giderilmeden veya yetkili risk kabulü olmadan yayın kapısı kapanmaz.

## Canlı kurulum karşılaştırması

5 Ekim salt okunur kontrolde Ubuntu 22.04.3 LTS, Node 22.23.2, PM2 7.0.3, PostgreSQL 16.14 UTF8, Nextcloud 34.0.2 ve aktif ClamAV servisi görüldü. `pg_trgm` ve `und-x-icu` mevcut. Canlı iki servis `/home/filehub/apps/file-hub-buray` altında eski standalone portal ve derlenmiş API kullanıyor; hazırlanmış üç süreçli şablon bu kurulumla aynı değildir. Bunlar servis envanteridir; gerçek DMS tarama/yükleme/kurtarma kabulünün yerine geçmez.

Canlı checkout `b3e116f6d5898b5ace6e7e2836f8c610a3a3a628` üzerinde commitlenmemiş ERP/core değişiklikleri ve yerelde bulunmayan dokuz uygulanmış migration içerir. Yerel geliştirme bu değişiklikleri ezerek dağıtılamaz. Secret içermeyen kaynak kopyası ayrı yerel alana alınmıştır. Structure-only ERP köprüsü eski şema ve mevcut yerel zincirde kullanıcı/kota/oturum/migration geçmişini koruyan izole testlerden geçti; bütün eksik DMS migration'larıyla canlı başlangıç provası ayrıca gerekir. Canlı veritabanı/env değiştirilmemiş, servis yeniden başlatılmamıştır. Kullanıcı, kota ve audit politikalarını değiştiren eski bakım/sync script'leri bir yayın adımı değildir.

Kullanıcı iki özel hesabın kendisine ait olduğunu bildirdi ve bu hesapların mevcut tam ortak-alan erişimi/log muafiyetinin korunmasını istedi. İstisnalar silinmez veya gizlice genel kurala dönüştürülmez. Legacy DB audit INSERT engeli yeni transaction'larla uyumlu hale getirilmeden bu hesapların sorunsuz ERP/DMS kullanımı kabul edilmiş sayılmaz. Diğer kullanıcıların rol/alan/DMS erişimi korunmalıdır.

## ERP girişinin güvenli işletimi

`ERP_AUTH_ENABLED=false` varsayılan kapalıdır. Canlıda kullanmak için mevcut ERP uç noktası ve secret yerinde korunarak açık opt-in gerekir; `ERP_API_URL` production'da HTTPS ve `ERP_SSO_SECRET` güçlü 32–512 karakter değer olmalıdır. Boş/örnek değer başlangıçta reddedilir; gerçek secret env veya secret yönetiminde kalır. `STEP_UP_TTL_MINUTES` varsayılan 15'tir. Yerel test fixture'ı canlı ERP hesabı değildir.

Mevcut hesap ERP kullanıcı kimliği ve tenant kimliğiyle eşleşir; e-posta üzerinden kendiliğinden bağlama, hesap oluşturma, rol değiştirme veya kota yeniden atama yapılmaz. Bağlı hesap yerel parola fallback'i kullanmaz; parola ERP'de yönetilir. Kullanıcı yönetimine yalnız `erpManaged` gösterilir, ERP UUID'leri veya secret verilmez. SSO bileti kısa ömürlüdür; replay kaydı, profil, oturum ve audit transaction'ı birlikte commit olur. Giriş bileti frontend URL fragment'ından istekten önce kaldırılır; localStorage/sessionStorage'a yazılmaz veya sayfa yenilemesinde tekrar denenmez.

Kritik production yönetim işlemleri geçerli oturum ve CSRF yanında yeniden parola doğrulaması ister. UI explicit `STEP_UP_REQUIRED` yanıtında bir doğrulama dialog'u açar; başarılı doğrulama sonrası yalnız bir kez yeniden gönderir. İptal/Escape mutation'ı tekrar etmez. Parola tarayıcı depolamasına/loga yazılmaz; bağlı hesapta ERP parolası doğrulanır. Gerçek ERP/MFA, reverse proxy/origin, mevcut özel hesap istisnaları ve session kabulü canlı geçiş öncesi zorunludur.

## Opsiyonel dış servislerin kapalı profili

OpenAI ve Gmail kullanılmayacaksa API ve worker'ın ortak environment dosyasında `DMS_CONTRACT_REVIEW_ENABLED=false`, `DMS_AI_CLASSIFICATION_ENABLED=false` ve `DMS_GMAIL_INTAKE_ENABLED=false` değerlerini açıkça tutun. Üç bayrak bütün ortamlarda varsayılan kapalıdır; anahtar/token eklemek veya sistem yöneticisinin sınıflandırma tercihini açması tek başına dış bağlantı başlatmaz. Değişiklikler süreç yeniden başlatıldığında alınır. Bu profil mevcut FileHub dosya/alan işlemlerini, yerel OCR'ı veya kural tabanlı kabul yönlendirmesini kapatmaz; malware scanner kabulü ayrı zorunlu kapıdır.

Yetkili kullanıcının `GET /api/dms/settings` yanıtında `contractReviewEnabled=false`, `contractUserKeyAllowed=false`, `gmailIntakeEnabled=false` ve `aiClassification.enabled=false` görülmelidir; yanıt secret içermez. Belge detayında AI inceleme başlatma/anahtar formu görünmez, kapalı durum açıklanır; kayıtlı incelemeler görüntülenebilir ve mevcut yerel taslak akışı korunur. Kabul ekranında Gmail alım ve otomatik yenileme kontrolleri devre dışıdır. Kimlik, CSRF ve içerik yetkisi yine zorunludur; kapalı durum yetkisiz kullanıcıya belge görünürlüğü sağlamaz. Yetkili yeni inceleme `503 CONTRACT_REVIEW_DISABLED`, Gmail alımı `503 GMAIL_INTAKE_DISABLED` alır; kullanıcı anahtarı veya eski ayarlar bayrağı aşamaz.

Production'da inceleme veya sınıflandırma bayrağını açmak biçimsel olarak geçerli sunucu `OPENAI_API_KEY` gerektirir; eksik/geçersiz ayar uygulama açılışını reddeder. Production kullanıcı anahtarı her zaman reddedilir (`403 CONTRACT_USER_KEY_DISABLED`). Sınıflandırma ayrıca düzenlenebilir `aiClassification` tercihini gerektirir. Gmail bayrağı açıkken OAuth client/secret/refresh token, etiket, geçerli mailbox ve intake UUID zorunludur; alan türü, sahipliği ve posta kutusu eşleşmesi çalışma zamanında ayrıca denetlenir. Biçimsel ayar kontrolü hesabın erişim, quota veya token geçerliliğini kanıtlamaz.

Bir özelliği gerçekten açmadan önce ayrı staging hesabıyla veri işleme/saklama ve model erişimi, kullanım/maliyet sınırı, token/anahtar rotasyonu, sağlayıcı quota/timeout/revocation, Gmail mailbox/etiket/ek ve cursor/idempotency kabulü yapılmalıdır. Hassas gerçek belgeler smoke fixture'ı olarak kullanılmamalı; secret değerleri kanıta/loga kaydedilmemelidir. Kabul yapılana kadar ilgili bayrak kapalı kalmalıdır. Yerel sentetik sağlayıcı testleri gerçek servis kabulü değildir; kullanılmayan servis için güvenli kapalı profilin kanıtıdır. OpenAI `store:false` ayarının saklama garantisi sınırı [güvenlik belgesinde](security.md#zorunlu-kontroller) açıklanır.

## Belge türü migration ve yönetimi

Katalog migration'ı mevcut tür adlarını boş v1 şemalarına bağlar; belge kimliği, numarası ve geçmiş metadata JSON'u değişmez. Yerelde temiz migration zinciri ve izole eski-veri backfill testi vardır; production veri kopyasında uygulama/geri dönüş ve backup doğrulaması henüz yapılmamıştır. Uygulamadan önce veri envanterindeki tür adlarının 80 karakter sınırına uyduğunu ve PostgreSQL/Nextcloud yedeğinin birlikte geri yüklenebildiğini doğrulayın. Migration dosyalarını değiştirmeyin veya geri almak için şema tablolarını silmeyin.

Tür yönetimi yalnız sistem yöneticisine açıktır. Her alan değişikliği yeni immutable şema sürümüdür; eski belgeler kendi şemalarında kalır. Güncel şemaya yükseltme kullanıcı tarafından açıkça yapılır ve zorunlu alanları doğrular. Türü kapatmak yeni kullanımı engeller; eski belgeyi veya sürümünü silmez. Dinamik değerler audit'te varsayılan redakte edilir ve otomatik tam metin indeksine alınmaz. Kullanım ve kabul sınırları [geliştirme belgesinde](development.md#belge-türleri-ve-dinamik-alanlar) açıklanır.

## Belge kodu migration ve sayaç güvenliği

Kod migration'ı eski belge ve sürüm numaralarını değiştirmeden rezervasyon defterine aktarır. Eski yinelenen kodlar yeniden numaralanmaz; yeni yazımlar kurum genelinde rezervasyon kontrolünden geçer. Şemalar ve verilen numara kayıtları append-only trigger ile korunur. Sayaç, rezervasyon, belge ve sürüm tabloları aynı PostgreSQL yedeğinde birlikte geri yüklenmelidir; sayaç sıfırlama veya rezervasyon silme bir bakım yöntemi değildir. Gerçek production veri kopyasında migration ve restore tatbikatı halen audit kabul kapısıdır.

Sistem yöneticisi başlangıç alt sınırını artırabilir fakat sayaç geriye gitmez. Tür şemasını devre dışı bırakmak yeni belgeleri kurum varsayılanına geçirir; mevcut numara ve geçmiş pinler korunur. Manuel politikalar belge erişim yetkisini genişletmez. Kullanım, çakışma sınırı ve testler [geliştirme belgesinde](development.md#merkezi-belge-kodları) açıklanır.

## İlişki geçmişi ve migration

İlişki migration'ı mevcut belge ve sürümleri yeniden yazmaz. Bağlantı kaldırma geçmişi ve audit birlikte yedeklenmelidir. İlişki satırını elle silmek veya uçlarını/türünü değiştirmek DB trigger'ıyla reddedilir; belge FK'ları kalıcı belge silmesini de engeller. Gelecek retention/imha fazı ilişki geçmişini de kapsamalıdır; trigger veya FK devre dışı bırakmak bakım yöntemi değildir. SQL yetkili ilişki/aday okumaları 100k belge ve 99.999 bağlantıda yerelde test edilmiştir; büyük grafikte yazım/döngü kontrolü, gerçek eşzamanlı yük ve production veri kopyası migration/restore kabulü halen açıktır.

İlişki yönetimi mevcut düzenleme iznini kullanır, yeni rol veya özel içerik erişimi vermez. Onaylı sürüm değişmez; hold ve kapalı alan altında ilişki ekleme/kaldırma yasaktır. Ayrıntılar [geliştirme belgesinde](development.md#belge-ilişkileri) açıklanır.

## Arama indeksleri migration koşulları

Arama migration'ı [PostgreSQL 14+ SQL-standard function body](https://www.postgresql.org/docs/14/sql-createfunction.html) desteği, UTF8 veritabanı, ICU `und-x-icu` collation ve `pg_trgm` extension ister. Yerel kanıt PostgreSQL 18 üzerindedir; hedef sunucuda bu koşullar ve production veri kopyası ayrıca doğrulanmalıdır. Migration yetkili DB rolüyle extension/index kurar; runtime rolüne superuser/extension yönetimi vermeyin. Önce `pg_available_extensions` ve `pg_collation` envanterini, yeterli disk/WAL kapasitesini, tablo boyutlarını ve yedeği doğrulayın. Bu çalışma sunucuda migration veya deploy uygulamamıştır.

Migration normal `CREATE INDEX` kullanır; büyük canlı tablolarda yazma kilidi, disk ve WAL maliyeti vardır. Production kopyasında süre/kilit ölçülüp bakım penceresi belirlenmeden uygulamayın. `CREATE INDEX CONCURRENTLY` ve parçalara ayrılmış kurulum gerekiyorsa ayrı incelenmiş rollout hazırlanmalıdır; uygulanmış migration dosyası değiştirilmez. ICU/normalizasyon kuralları değiştiğinde expression indekslerinin yeniden kurulması gerekir; eski indeksle yeni fonksiyon davranışını karıştırmayın.

Yerel eski-veri testleri belge metadata'sının, sürüm snapshot'ının, sayfa metninin ve iş kayıtlarının korunmasını doğrular. `20261005190000_document_queue_indexes` migration'ı belge ve bekleyen iş FIFO indekslerini ekler; aynı normal index kurulum/kilit koşulları geçerlidir. Export için eklenen `20261005200000_document_export_index` indeksi, transaction-local materialization'a geçişte `20261005200100_document_export_materialized_snapshot` ile kaldırılır; uygulanmış migration geçmişi değiştirilmez. İki adımın birlikte eski veriyi koruduğu test edilir. 100k sentetik kayıtla ana liste/arama/stats; aynı veri kümesindeki 50k kabul, 4.002 iş, 50k belge/4.002 sürümlük tam JSON export ve 99.999 bağlantıyla ilişki/aday sayfaları test edilmiştir. İlişki okumaları mevcut incident/metadata indekslerini yeniden kullanır; bu değişiklik yeni migration gerektirmez. Production eşzamanlı yük ve gerçek veri kopyası kabulü yoktur. Filtre, cursor ve test sözleşmesi [geliştirme belgesinde](development.md#belge-merkezi-arama-ve-sayfalama) açıklanır.

Arama ve dinamik filtreler hassas değerleri query parametresinde taşıyabilir. API logger DMS/admin-DMS query kısmını redakte eder; bu tek başına reverse proxy, APM veya network trace kayıtlarını temizlemez. Nginx şablonu HTTP context'inde query içermeyen `$uri` tabanlı `filehub_safe` access formatı kullanır; tam `$request`/`$request_uri`, cookie ve Authorization kaydetmez. APM URL/query capture ayrıca kapatılmalı veya aynı şekilde redakte edilmelidir. URL yolunda hassas veri bulunan endpoint'ler için ek path redaksiyonu gerekir. Gerçek proxy/APM üzerinde redaksiyon kabulü tamamlanmadan hassas filtrelerle production kullanımı kabul edilmez; lokal şablon testi bu kapıyı kapatmaz.

## JSON envanter işletimi

Export runtime DB rolünün [veritabanı TEMPORARY yetkisi](https://www.postgresql.org/docs/current/sql-grant.html) ve mevcut tablo okuma/audit yazma izinleri olmalıdır. Kalıcı tablo oluşturma veya superuser gerektirmez. Transaction içinde `statement_timeout=15s`, `work_mem=8MB` uygulanır; [ON COMMIT DROP geçici tablolar](https://www.postgresql.org/docs/current/sql-createtable.html#SQL-CREATETABLE-ON-COMMIT) kimlikleri saklar. [PgBouncer pooling sözleşmesinde](https://www.pgbouncer.org/features.html) transaction pooling backend'i transaction boyunca korur ve ON COMMIT DROP tabloları destekler; statement pooling çok-statement transaction'lara izin vermez. Hedef pooler/runtime rolüyle staging kabulü ayrıca gerekir.

Servise ait özel TMPDIR ve disk bütçesi ayırın; klasör başka kullanıcılara açık olmamalı, manifest içeriği veya cache path loglanmamalıdır. API instance'ı en fazla iki 512 MiB dosya, kullanıcı başına bir dosya hazırlar. OS disk kullanımına ek olarak PostgreSQL geçici tablo/sort alanını planlayın; global `temp_file_limit`, disk quota, şifreleme ve çok-instance kapasitesi işletim ekibince sınırlandırılmalıdır. Uygulamanın yaklaşık 1 MiB'de bir yaptığı 64 MiB boş-alan kontrolü başka servislerin eşzamanlı disk tüketimini atomik olarak engellemez. Reverse proxy'nin yanıtı ayrıca bellekte/diske buffer etmediği ve istemci iptalini upstream'e ilettiği hedef proxy ile test edilmelidir; API backpressure testi tek başına proxy resource sınırlarını kanıtlamaz.

Byte sınırı `413`, yetersiz disk `507`, dolu export slotu `429`, değişen görünürlük/güvenlik bağlamı `409` döndürür; hiçbir kayıt sessizce kesilmez. Her DB fazı en fazla 60 saniye, hazırlık+transfer toplamı en fazla beş dakikadır. Hazırlık sonrası HTTP stream DB transaction'ı tutmaz. Başarılı hazırlık audit'i istemcinin indirme tamamladığının kanıtı değildir. İstemci kopması ve `preClose` dosyayı kaldırır; SIGKILL kalıntısı POSIX API açılışında yalnız doğrulanmış ölü süreç klasörlerinden temizlenir. Startup temizlik sayısı ve `DOCUMENT_EXPORT_CLEANUP_FAILED` log kodu izlenmeli; kimliği/izinleri bozulmuş klasörlere kör toplu silme uygulanmamalıdır. Ayrıntılı davranış ve yerel test bütçeleri [JSON envanter sözleşmesinde](development.md#json-envanter-aktarımı) bulunur. Hedef dosya sistemi/pooler, disk doluluğu ve gerçek production veri kopyası kabulü açık kapılardır.

## DMS yükleme kaynak sınırları

Production `DMS_MAX_DOCUMENT_BYTES` en fazla 20 MiB'dir; daha yüksek değer başlangıçta reddedilir. DMS büyük dosya veya resumable upload desteği iddia etmez. Belge oluşturma ve yeni dosya sürümü aynı API process kapasitesini paylaşır: `DMS_MAX_CONCURRENT_UPLOADS=2` (1–2), `DMS_MAX_PENDING_UPLOADS=32` (0–64), `DMS_UPLOAD_QUEUE_TIMEOUT_MS=5000` (100–30.000 ms). Kimlik/CSRF ve kapasite kontrolü multipart belleğe alınmadan önce çalışır. Kuyruk taşması veya bekleme süresi aşımı `429 DMS_UPLOAD_BUSY` ve `Retry-After: 1` üretir; istemci aynı upload kimliğiyle kontrollü yeniden denemelidir. Kapasite API instance başınadır; replica sayısıyla toplam kaynak ihtiyacı artar.

`DMS_UPLOAD_RECEIVE_TIMEOUT_MS=120000` (1.000–300.000 ms), kabul edilen isteğin gövde alımına mutlak süre sınırı koyar; aşımında socket kapanır, istemciye bir HTTP `408` ulaşması garanti edilmez. Ayrıştırma/validasyon/depolama hatası ve gövde alırken istemci iptali kapasiteyi geri verir. Depolama/DB işlemi başladıktan sonra istemcinin kopması slotu erken serbest bırakmaz; commit veya telafi tamamlanana kadar tutulur. Kapanış yeni/kuyruktaki istekleri reddeder, eksik gövdeleri sonlandırır. DMS PUT/MOVE için kalıcı journal ve sınırlı recovery vardır; harici yazım ile DB tek atomik işlem değildir. Gerçek servis/host kaybı kabulü ayrıca gerekir.

Nextcloud'a aktarım mevcut streaming primitive'iyle en fazla 64 KiB byte view'ları kullanır; yeni tam dosya kopyası oluşturmaz. Ayrı 192 MiB V8 heap'li gerçek API process testi, 20 eşzamanlı isteğin her biri 20 MiB iken en fazla iki WebDAV PUT, doğru sürüm byte/checksum'u, depolama hata/kota rollback'i ve 20 MiB + 1 byte için `413` doğrular. RSS ölçümü istemci/test storage/build süreçlerini içermez; API multipart, doğrulama, scanner, DB ve fetch işini içerir. Yerel regresyon bütçesi 256 MiB RSS artışı ve 96 MiB heap artışıdır; son ölçümler audit'tedir. Bu bir OS bellek limiti, gerçek ClamAV/Nextcloud ölçümü veya production SLA değildir. API baseline, manifest ve worker bütçelerini de hesaba katın; PM2 memory restart sert bir cgroup/RSS sınırı değildir. Nginx şablonundaki 32 MiB body sınırı ve `proxy_request_buffering off` davranışını gerçek proxy'de ayrıca doğrulayın.

## DMS worker işletimi

Worker ayarları ve yerel doğrulama [geliştirme belgesinde](development.md#kalıcı-belge-işleme) açıklanır. Production'da istemci çıkarım API'si kapalıdır. `DMS_MALWARE_SCANNER_MODE=disabled` güvenli bir kapalı durumdur; yeni dosya kabul edilmez. Gerçek ClamAV kullanılacaksa temiz belge, EICAR, timeout ve servisin kapanması ayrıca staging'de doğrulanmalıdır. İşleyen dosyalar için scanner imza güncelliği ve motorun dosya boyutu sınırı DMS sınırıyla uyumlu olmalıdır.

`DocumentJob` ve `DmsOutbox` için en eski bekleyen iş yaşı, expired lease ve `deadLetterAt` dolu satır sayısı izlenmelidir. API `/readyz` worker'ın ilerlediğini kanıtlamaz. İşçi logları belge içeriği veya secret yazmaz; ayrıntılı kuyruk hatası yerine sabit hata kodları tutulur. Production alarm/metrik servisi henüz tamamlanmamıştır.

Hata kuyruğundaki dosya işi, belge düzenleme yetkisi olan kullanıcı tarafından UI veya `POST /api/dms/documents/:id/reprocess` ile yeniden kuyruğa alınır. Aktif lease ve `INFECTED` sürüm reddedilir. Kabul yönlendirmesi token ile sınırlandırılır; lease 20 saniyede yenilenir ve işin mutlak süresi üç dakikadır. Yönlendirme dead-letter olayının yönetim/replay arayüzü ayrı açık kapsamdır; DB satırlarını incelemeden topluca sıfırlamayın.

## Depolama journal ve operatör kurtarması

`20261006020000_storage_operations` kalıcı PUT/MOVE kaydı ve kota rezervasyonu ekler. `20261006040000_storage_operation_utc_defaults` UTC varsayılanlarını ileri migration ile düzeltir; uygulanmış eski dosya değiştirilmez. DMS ve çekirdek upload kabulü aynı alan kilitleri/rezervasyonlarını hesaba katar. Belge, sürüm, byte sayacı, journal sonucu ve audit ilgili domain transaction'ında birlikte kaydedilir. Belirsiz sağlayıcı sonucunda referanslı dosya tahminen silinmez; kayıt inceleme durumuna geçebilir ve rezervasyon korunur.

Worker başlangıcında ve 30 saniyelik bağımsız döngüde en fazla on journal kaydını işler; recovery çağrısı 30 saniyeyle sınırlandırılır. Açık journal bulunan belgede dosya okuma/çıkarım/yönlendirme engellenir. Gecikmiş sağlayıcı PUT/MOVE sonuçları yeniden kontrol edilir. Bu döngü bütün tenant'ın bilinmeyen eski dosyalarını veya ZIP paketlerini otomatik silen genel orphan taraması değildir.

Operatör aracı `npx tsx server/scripts/storage-recovery.ts inspect <UUID>` ve `recover <UUID>` sağlar. `retry` ve `resolve` aktif sistem yöneticisinin `--actor` kullanıcı adını ve anlamlı `--reason` gerekçesini ister; `resolve --reconcile-quota` açık kota mutabakatıdır. Çözüm fiziksel dosya hash/boyut ve domain referanslarını denetler, immutable audit üretir; bilinmeyen dosyaları korur. UUID, günlük ve iş durumunu inceleyin; satırları veya reservation/lease alanlarını elle topluca temizlemeyin. Gerçek Nextcloud, restore ve depolama kapasitesi kabulü halen zorunludur.

Child process V8 heap limiti native parser/OCR belleğini sınırlamaz ve environment minimizasyonu dosya sistemi/ağ izolasyonu sağlamaz. Yerelde gerçek API/worker süreçlerinin yeniden başlatılması ve SIGKILL sonrası dosya işi kurtarması test edilmiştir; depolama Nextcloud test çiftidir ve scanner geliştirme modundadır. Üretim kabulünden önce işletim sistemi düzeyinde bellek/CPU/process/ağ sınırları, gerçek servislerle uzun yönlendirme/telafi ve backup/restore tatbikatı gereklidir. PM2 process tanımı yerelde gözden geçirilmiştir; production'da çalıştırıldığı veya audit'in kapandığı iddia edilmez.

## Uygulama içi bildirim işletimi

`20261005220000_document_notifications` expand migration'ı iki kullanıcı bildirim tablosu ve `DmsOutbox.deliveryCursor` alanı ekler; mevcut belge/sürüm/iş akışı verisini yeniden yazmaz. Routing olaylarında cursor boş kalır. Kullanıcı tercihleri başlangıçta açıktır. Receipt yalnız olay, kullanıcı ve belge kimliklerini içerir; güncel başlık/numara listeleme sırasında merkezi yetki filtresiyle çözülür. Bildirim verileri ve outbox aynı PostgreSQL yedeğinin parçası olmalıdır.

Bildirim teslimatı ayrı DMS worker döngüsünde çalışır; API'nin hazır olması veya portalın açık olması teslimatın ilerlediğini kanıtlamaz. `DOCUMENT_NOTIFICATION` türü için bekleyen en eski olay yaşı, `nextAttemptAt`, ardışık `attempts`, `deliveryCursor` ilerlemesi ve dead-letter sayısı ayrıca izlenmelidir. Alıcı partisi en fazla 50 kullanıcıdır; receipt ve cursor tek transaction'da commit olur. DB hatasında parti geri alınır, bounded backoff uygulanır ve `DMS_PROCESSING_MAX_ATTEMPTS` sınırında dead-letter olur. Uzun OCR/yönlendirme işi bildirim gecikmesini artırabilir; bu döngü gerçek zamanlı SLA sağlamaz.

`NOTIFICATION_PAYLOAD_INVALID` bozuk olay, `NOTIFICATION_DELIVERY_FAILED` teslimat transaction hatası, `NOTIFICATION_EXPIRY_INVALID` hatalı eski geçerlilik tarihi içindir. Sabit kodlar hassas içerik taşımaz. Hata nedenini ve ilgili olay türünü incelemeden outbox lease/cursor/attempt alanlarını topluca sıfırlamayın; yönetim/replay ekranı bu fazda yoktur. Bildirim tekilliği tekrar receipt'i önler ama yanlış hedef veya bozulan politikayı kendiliğinden düzeltmez.

UTC bugün ile yedi gün sonrasındaki geçerlilik tarihi hatırlatmaları 50 belgelik partilerle oluşturulur. Boş parti sonrası bir sonraki tarama en erken 60 saniye sonradır; gerçek çalışma aralığı worker işlerine bağlıdır. Aynı tarih için tekrar olay üretilmez; tarih değişmişse, geçmişse veya belge iptal/arşiv/ret durumundaysa eski olay teslim edilmez. Bu mekanizma retention süresi belirlemez ve fiziksel silme yapmaz. Kullanıcı kategori tercihini kapatabilir; böyle bir durumda işlem audit'i yine korunur. E-posta, harici push ve kurumsal alarm servisi bu kapsamda değildir.

## Saklama politikası migration ve güvenli kapalı imha

`20261005230000_document_retention_policies` expand migration'ı tür başına politika ve immutable politika sürümlerini, belgeye nullable politika/start-date pinlerini ekler. Eski belgeler, sürüm JSON'ları ve audit yeniden yazılmaz; hiçbir kurumsal süre seed edilmez ve yeni politikalar varsayılan kapalıdır. Politika, şema, belge bağlantısı ve audit aynı PostgreSQL yedeğinde korunmalıdır. Eski şema satırını UPDATE/DELETE etmek trigger'la reddedilir; migration veya bakım için trigger devre dışı bırakmayın.

Yönetici politika kurallarını, alan sahibi belgeye bağlamayı yönetir. Katalog yetkisi özel belge erişimi değildir. Politika bağlama dosya sürümü üretmez ve mevcut/yayınlanan sürümü değiştirmez; belge revision'ını artırır. Başlangıç tarihinin UTC gün snapshot'ı alınır; sonraki metadata/yayın değişimi otomatik süre başlatmaz veya sıfırlamaz. Eksik başlangıç raporda engel olarak kalır. Aktif olmayan veya güncelliğini yitirmiş şema yeni bağlamada reddedilir; eski pinler ve geçmiş korunur.

Rapor fiziksel belge imhası yapmaz; imha her yanıt/UI'da kapalıdır. Kullanıcı 6 Ekim 2026 tarihinde bu sürümün fiziksel imha yapmamasını açıkça kabul etti. `20261006030000_retention_review_evidence` inceleme, ayrı kişilerin kararı ve immutable kanıt kaydını ekler. 2–5 gerçek, yetkili kullanıcı onayı tanımlanabilir; talep eden kendi talebini onaylayamaz ve vekalet farklı kişi şartını karşılamaz. Belge revision'ı, politika, dosya hash'leri ve güncel yetkiler kontrol edilir; hold, kapalı alan veya değişen kanıt incelemeyi engeller. Son karar, kanıt ve audit tek transaction'dadır. Bu kayıt elektronik imza, yasal politika onayı veya imha tutanağı değildir; belgeler ve yedekleri korunur. Fiziksel belge imhası endpoint'i, scheduler'ı veya açılabilir deployment bayrağı yoktur. Kurum onaylı saklama süreleri geliştirme sırasında varsayılmaz; yönetimden tanımlanır. ZIP nesnelerinin mevcut iptal/sona erme bakımı belge imhasından ayrıdır; arşiv tutarlılığı ve gerçek yedekten geri dönüş kendi yayın kabul kapılarında doğrulanır. Mevcut sağlayıcı günlük tam sunucu imajı yaklaşımı [arşiv ve veri koruma](backup-and-archive.md) belgesindedir.

## ZIP arşivinin DMS erişim sınırı

`20261006010000_archive_document_manifest` expand migration'ı `ArchiveJob.dmsManifest` alanını ekler. Eski paketler veya referanslar silinmez; geçmiş paketlere tahmini güvenlik kaydı atanmaz. İçerik kanıtı bulunmayan eski hazır ZIP'ler indirmeye kapatılır ve UI yeniden oluşturmayı ister. Geçişi yayın öncesinde duyurun; kurumun günlük tam sunucu imajı yedeği bundan bağımsızdır.

Yeni ZIP'lerde DMS dosyaları merkezi indirme yetkisi, production'a uygun tarama kanıtı, boyut ve SHA-256 ile doğrulanır. Hazır paket indirilirken güncel alan sahipliği ve tüm belge/sürüm bağları tekrar kontrol edilir. Bir dosya engelliyse paket bütünüyle reddedilir; sessiz kısmi arşiv yoktur. Normal ortak dosyalar mevcut arşiv akışında kalır. Manifest sunucuya özeldir; arşiv API çıktılarında belge kimliği/özel yol/checksum listesi bulunmaz. Özel Nextcloud servis klasörünü portal kullanıcılarına yazılabilir hale getirmeyin.

Arşivleme depolama/kota journal'ının veya restore tatbikatının yerine geçmez. 100.000 dosya/klasör girişi ve mevcut byte sınırı kaynak tüketimini sınırlar; gerçek geçici disk kapasitesi ve Nextcloud kabulü ayrıca gereklidir. Ayrıntılar [arşiv ve veri koruma](backup-and-archive.md) belgesindedir.

## Periyodik depolama fark raporu

DMS worker başlangıcında ve beş dakikalık aralıklarla OCR'dan bağımsız gözlem çalıştırır. Global, lease/token ile korunan UUID cursor her koşuda en fazla 10 etkin/provision edilmiş alanı sırayla seçer. Son koşu, ilerleme ve alan gözlemleri ayrı typed tablolara yazılır; domain sayaçları veya Nextcloud dosyaları değiştirilmez. Aktif işlem, değişen veritabanı/sağlayıcı kullanımı ve doğrulanamayan kota başarı sayılmaz.

Tek alanda 1.000 referans/giriş, 50 belge klasörü, 1 MiB WebDAV liste yanıtı; toplam koşuda 30 saniye ve kanıtta en fazla 20 hash'lenmiş örnek sınırı vardır. Aynı fiziksel dosyayı paylaşan metadata sürümleri tekilleştirilir. Eksik/boyutu uyuşmayan dosya, kayıtsız yol ve sağlayıcı–uygulama kullanım farkı raporlanır. Dosya içeriği okunmaz; bu kontrol checksum veya antivirüs kabulü değildir. Limit aşımında TRUNCATED/INCOMPLETE açıkça kaydedilir; büyük alanın tamamının tarandığı veya bütün orphan'ların bulunduğu iddia edilmez.

`npx tsx server/scripts/storage-reconciliation.ts latest` son teknik raporu okur; `run` tek sınırlı gözlem başlatır. CLI server operatörüne yöneliktir, browser yetkisini genişletmez. Onarım/silme komutu yoktur; bilinmeyen dosyalar korunur. Tamamlanmış run ve gözlem kanıtı UPDATE/DELETE/TRUNCATE ile değiştirilemez; dosya adı, mount ve içerik örneklerde bulunmaz. Teknik kanıt aktör kimliği içermez. Gerçek Group Folders kota semantiği, dış Nextcloud yazarları ve host kapasitesi ayrı yayın kabulü gerektirir.

## API kapanışı ve yeniden başlatma

API SIGINT, SIGTERM veya SIGHUP aldığında Fastify kapanışını yalnız bir kez başlatır. Bekleyen istekler, arşiv işi ve erişim reddi audit yazımları mevcut `onClose` yolundan tamamlanır; ardından Prisma bağlantısı kapanır ve süreç `0` ile çıkar. `SHUTDOWN_TIMEOUT_MS` varsayılanı 25.000 ms, izin verilen aralık 1.000–120.000 ms'dir. Süre aşımı veya kapanış hatası `1` ile biter; zorunlu kapanış tamamlanmamış dış depolama işlemlerini atomik hale getirmez.

Hazırlanmış PM2 tanımında portal/API `kill_timeout=30000`, worker `kill_timeout=310000` kullanır. Bunlar varsayılan kapanış ve dosya işleme sürelerinden uzundur; süre ayarlarını artırırsanız supervisor grace süresini de uyumlu değiştirin. Kabul yönlendirmesinin sınırlı lease yenileme ve token fencing regresyonu yerelde doğrulanmıştır. PM2 restart, gerçek servis arızası ve host kaybı yerel süreç testinin kapsamında değildir; production runbook kabulünde ayrıca doğrulanmalıdır.

## Disk eşiği

`STORAGE_BLOCK_PERCENT` yapılandırması tek başına işletim sistemi diskini izleyen veya %95 dolulukta tüm yüklemeleri durduran bir mekanizma değildir. Bu sürüm için `statvfs` denetimi veya sunucu disk kapasitesi doğrulanmış gibi sunulmaz. Ortak alanların uygulama kotası ile Nextcloud servis hesabının fiziksel kapasitesi ayrı sınırlardır; host ve geçici disk kapasitesi yayın kabulünde ayrıca ölçülmelidir.

ZIP kabulü Nextcloud servis hesabının WebDAV kota bilgisini ve kalıcı arşiv rezervasyonlarını birlikte değerlendirir. Sağlayıcı sonlu kullanılabilir kapasite bildirmiyorsa `ARCHIVE_SERVICE_CAPACITY_BYTES` açık, doğrulanmış servis kapasitesi olarak tanımlanmalıdır; varsayılan tahmini kapasite yoktur. Kullanım bilgisi okunamıyor veya kapasite bilinmiyorsa yeni ZIP yazımı güvenli biçimde reddedilir. Bu ayar sunucu diskini ayırmaz, kota oluşturmaz veya günlük sunucu imajının yerine geçmez. ZIP üretimindeki geçici dizin ve Nextcloud'daki paket de disk tüketir; gerçek kapasite/yük kabulü tamamlanmadan backup veya sınırsız ölçek garantisi verilmez.
