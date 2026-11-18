# FileHub Belge Merkezi ve Belge Kabul — Production Readiness Audit

> Audit tarihi: 5 Ekim 2026
>
> Kapsam: Belge Merkezi, Belge Kabul ve bunların FileHub çekirdeğiyle entegrasyonu
>
> Çalışma ortamı: Yerel doğrulama, ayrılmış sentetik servis testleri ve 6 Ekim kullanıcı talebiyle kontrollü canlı yayın
>
> Başlangıç kararı: **Production-ready değil**

## 18 Kasım 2026 16:58 — Favicon yayını ve yerel temizlik

Sıla branch'inin Buray favicon değişikliği `154aba0` ile main'e merge edilip aynı gün 16:58 Europe/Istanbul'da canlıya alındı. Backend, schema, dependency ve runtime betikleri önceki doğrulanmış `f2e9ff2` ile aynıdır. Yerel lint/TypeScript/build/SSR ve production portal/CSP, Linux native build/SSR/favicon kontrolleri ve canlı tarayıcıda PNG SHA-256 eşleşmesi geçti. Bu asset değişikliğinde önceki bütün entegrasyon matrisi yeniden çalıştırılmadı. Üç servis online ve sıfır restart; 60 tablonun, 48 ledger kaydının ve yönetici politikalarının hash'leri korundu. Migration uygulanmadı, environment byte düzeyinde aynı kaldı.

Audit aynı tek duyurudan kaynaklanan 17 high kayıt gösterir; mevcut 14 günlük kullanıcı kabulünün sonu **2 Aralık 2026 16:08:47 Europe/Istanbul** olarak korunur. Main'de olduğu ve kaynak değişikliği bulunmadığı doğrulanan tek ek worktree, geçici branch, kullanılmayan üç sentetik veritabanı ve doğrulanmış eski kaynak/transfer arşivleri temizlendi; yaklaşık 3,9 GB geçici dosya/dizin büyüklüğü kaldırıldı. Aktif yerel geliştirme verisi ve bağımlılıklar korundu. Ayrıntılar [güncel yayın kaydındadır](production.md#güncel-yayın--18-kasım-2026).

## 18 Kasım 2026 16:11 — PDF envanter yayını ve süreli risk kabulü

Sıla geliştirmeleri ve düzeltmeler `f2e9ff2` ile main'e birleştirilip GitHub'a gönderildi. PDF envanterin uzun hazırlayan adı, sınırlandırılmış yazı ölçümleri ve filtreli belge sayımı/sayfalaması düzeltildi. Linux Node 22.23.2 üzerinde 187 unit, lint, TypeScript, native build ve SSR; yerelde 72 integration ve 40 farklı tarayıcı senaryosu geçti. Son PDF kaynağı için dokuz ilgili integration senaryosu ayrıca başarılıdır. Gerçek Nextcloud/ClamAV kabulünde yalnız yeni sentetik dosyalar kullanıldı ve temizlendi; canlı uygulama veritabanına yazılmadı.

50.000 belgeli PDF yerelde 4.834 ms, Linux'ta 58.096 ms içinde hazırlandı; her iki koşuda mevcut 60 saniye/RSS/heap kapıları korundu. Geniş Linux ölçek senaryosu daha sonraki değişmemiş FIFO kuyruklarının toplam yerel zamanlama eşiğinde başarısız oldu; bütün Linux ölçek paketinin geçtiği iddia edilmez. Derleme bittikten sonra aynı kuyruk sorguları ve tüm ilgili işlevsel kontroller 4.902 ms'de ayrı olarak geçti. Sonuç ve tekrarın kanıtı [güncel yayın kaydındadır](production.md#güncel-yayın--18-kasım-2026).

**DMS-P0-01 güncel durumu: kullanıcı tarafından 14 gün süreli koşullu kabul, açık giderilmedi.** Tam audit, [GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) kaynaklı 17 high zincir kaydı bildirir; duyurunun etkilediği `picomatch` sürümleri için yayımlanmış yama yoktur. Kullanıcının açık kabulü **18 Kasım 2026 16:08:47–2 Aralık 2026 16:08:47 Europe/Istanbul** aralığında geçerlidir ve otomatik uzamaz. Güvenilir kaynak/kilitli bağımlılık, güvenilmeyen glob kalıplarını build/lint zincirinden uzak tutma ve production sınır kontrollerini koruma koşulları [yayın kaydındadır](production.md#güncel-yayın--18-kasım-2026). CJS sınır testinin geçmesi açığın düzeltildiği anlamına gelmez; audit başarısız olarak korunur. Ekim'deki farklı duyuruya ait kabul kullanılmadı.

`f2e9ff2` 18 Kasım 2026 16:11 Europe/Istanbul'da canlıya alındı. Bakımda 60 tablonun, 48 eski ledger kaydının ve yönetici politikalarının hash'leri ile 131 dosyanın metadata/kota envanteri korundu. Yeni migration uygulanmadı; environment byte düzeyinde aynı ve 0600 kaldı. Üç PM2 servisi yeni release'te online ve sıfır restart; kalıcı ana/yedek dump aynı üç tanımı içerir. Dış sağlık/hazırlık uçları ve portal 200, korunan uçlar 401, development giriş ucu 404 döndürür. Canlı tarayıcı etkileşimi, nonce CSP ve istemci asset'leri doğrulandı. Önceki release korunur; Nginx ve diğer uygulamalar değişmedi.

## 17 Kasım 2026 — Kullanıcı yetkili canlı yayın

`32672f6` kaynağı ayrı release olarak 13:54 Europe/Istanbul'da yayına alındı. Yerel ana düzeltme commit'i `e6d0a21`; sonraki üç commit gerçek storage kabulünün yeni 12 tür/16 şema kataloğuna uyumunu ve iki Linux test harness sorununu giderir. Büyük veri senaryosunda üç ayrı export için toplam 300 saniye ayrıldı; mevcut arama, tek export, bellek ve kapanış bütçeleri değişmedi. Yükleme testinde erken HTTP reddi drain bekleyen test istemcisini iptal eder; yalnız 20 dosyalık sentetik bellek testinin admission penceresi 30 saniyedir. Production varsayılanları ve kısa queue timeout regresyonları değişmedi.

Linux Node 22.23.2 üzerinde 176 unit; 70 başarılı ilk integration testi ve düzeltilen iki senaryoyu içeren üç başarılı tekrar ile 72 farklı integration senaryosu doğrulandı. PostgreSQL 16.14'te dokuz migration/veri koruma testi, native production build, SSR/CSP kontrolleri ve tam sıfır-bulgulu dependency audit geçti. 50.000 belgeli export 45.867.349 byte üretti, hazırlık+taze yetki kontrolü 40.140 ms, RSS artışı 61.435.904 byte ve heap artışı 16.987.960 byte oldu. 20 eşzamanlı 20 MiB yükleme senaryosu 12.626 ms'de, en çok iki PUT ile geçti; RSS artışı 131.678.208 byte, heap artışı 2.628.944 byte idi. Bunlar sentetik tek-host ölçümleridir; üretim SLA'sı değildir.

Gerçek Nextcloud/ClamAV ve provider rollback/recovery kabulü yalnız sentetik dosyalarda geçti. Bakımda üç yeni migration uygulandı; 53 tablonun eski verileri, 45 eski ledger kaydı ve dört yönetici politikası korundu. Kesim envanterindeki 130 dosyanın metadata/kota kanıtı eşleşti. Üç PM2 servisi yeni release'te online, dış sağlık 200 ve canlı tarayıcı etkileşimi başarılıdır. Canlı veri kopyalanmadı. Yeni firma dizini tokenı yoktur; mevcut ERP SSO ve elle firma girişi korunur. Önceden var olan 97.765.989 byte kullanım sayacı farkı değiştirilmedi; DMS gözleminde eksik/uyuşmayan/bilinmeyen dosya yoktur. Yayın, test kapsamı ve işletim sınırları [güncel yayın kaydında](production.md) ve [gerçek servis kabulünde](real-services-acceptance.md) kayıtlıdır.

## 16 Kasım 2026 — Yerel güncelleme incelemesi

İnceleme tabanı `5c43fc6`: 13 Kasım'daki form/DOCX şablonları ve ERP/çoklu görev/sanal klasör güncellemeleri, dokundukları erişim ve depolama sınırlarıyla birlikte incelendi. Aşağıdaki 5–6 Ekim kayıtları tarihsel yayın kanıtıdır; bu bölüm yerel çalışma ağacındaki düzeltmeleri kaydeder.

- Geçmiş sürüm izni detay, dosya, sayfa metni, sabitlenmiş şablon, JSON envanter ve ZIP kontrollerinde birleştirildi. Envanter hazırlığı sonrası geçmiş izninin geri alınması da yeniden hazırlama gerektirir.
- Sanal klasör güncelleme/silme audit ile atomik yapıldı; görev revizyonu, yetki değerlendirmesinde okunan belgeyle kilitlenen belgeyi eşleştirir.
- DOCX üretiminde ağ I/O'su boyunca açık kalan numaralandırma transaction'ı kaldırıldı. Değiştirilemez `DocumentGenerationRequest` numara/metadata rezervasyonu, süreli token ve mevcut depolama journal'ı kullanılır. Başarısız üretimin numarası aynı isteğe ayrılmış kalır; normal yüklemenin rollback davranışı korunur.
- Üretim/önizleme, yükleme ve inceleme ortak kapasite sınırını kullanır. Uzun Türkçe/Unicode belge adlarında uzantı korunur ve fiziksel dosya adı UTF-8 bayt sınırına uyar. Üretilen içerik kaydedilen normalize edilmiş metadata ile eşleşir.
- React/React DOM/RSC `19.2.9` eşleşmesi ve diğer uyumlu paket düzeltmeleri uygulandı. `npm audit --omit=dev` ve tam `npm audit` 16 Kasım kontrolünde sıfır bulgu verdi. `check:local` artık tam audit çalıştırır; vinext/tsx/RSC için dev etiketi güvenlik kapsamını daraltmaz. Düzeltme kaynakları: [React/RSC duyurusu](https://github.com/advisories/GHSA-xqc2-xf4c-x3h3), [Zod duyurusu](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), [Minimatch duyurusu](https://github.com/advisories/GHSA-g3hv-75wg-m249).

Yerel kanıt: 176 birim, 72 entegrasyon testi; 35 genel Chromium senaryosu ve ayrı sunucu/ERP profilinde 7 senaryo başarılıdır (iki tekrar çıkarıldığında 40 farklı senaryo). TypeScript, lint, Prisma şema kontrolü, native Node production build, iki SSR kontrolü ve PM2 giriş noktası testi geçti. Node `22.23.2` ile iki production portal/CSP ve beş API/worker/işlemci sınır testi geçti. Altı CLI başlatma/kapatma/yeniden başlatma senaryosunu kapsayan operasyon testi de başarılıdır. Geçmiş politika/migration testleri açıkça talep edilen dört hesaplık log muafiyetine uyarlandı; diğer trigger/constraint'lerin, eski verinin ve uygulanmış migration ledger'ının korunması doğrulandı.

Bu çalışma canlı sürümü değiştirmez ve yeni gerçek servis kabulü iddiası taşımaz. ERP firma testi yerel sözleşme sağlayıcısını, depolama testleri gömülü PostgreSQL ve Nextcloud test çiftini kullanır. Yeni rezervasyon şeması `20261116010000_document_generation_reservations` ile yerelde uygulandı. Mimari ve davranış ayrıntıları [mimari kararlar](architecture.md) ve [Belge Merkezi](document-management.md) belgesindedir.

## 1. Amaç, kapsam ve karar ölçütü

Bu audit, Belge Merkezi ile Belge Kabul'ün birbirinden kopuk iki sistem olmadan aynı `Document` yaşam döngüsü üzerinde çalışmasını; FileHub'ın mevcut kullanıcı, alan, depolama, izin ve audit altyapısını yeniden kullanmasını; güvenlik, veri tutarlılığı, ölçeklenebilirlik ve operasyonel dayanıklılık açısından üretime hazır olmasını hedefler.

Ortak alan, temel dosya işlemleri, kullanıcı yaşam döngüsü ve platform yönetimi daha önce test edilip sunucuda çalıştığı için bu alanlar yeniden tasarlanmayacaktır. Yalnız DMS değişikliklerinin regresyon riski taşıdığı sınırlar yeniden doğrulanacaktır.

**5 Ekim 2026 kurum kararı:** Mevcut FileHub ortak alan ZIP arşivi ve sağlayıcının günlük sunucu yedeği yeniden kullanılacaktır; yeni bir yedekleme sistemi geliştirilmeyecektir. Kullanıcı depolama/kota tutarlılığı ve hata sonrası kurtarma çalışmalarının ertelenmemesini istemiştir; DMS-P1-05/P1-08 tam hedefte kalır. Günlük yedek anlık dosya/veritabanı uyumsuzluğunu otomatik onaran journal değildir. ZIP kapsamı ve DMS güvenlik sınırları yerelde; günlük yedeğin PostgreSQL/Nextcloud kapsamı ve sağlayıcının geri dönüş yöntemi yayın planında korunur.

**6 Ekim 2026 arşiv bütçesi kararı:** Yayındaki release toplam servis kapasitesi 20 GiB (`ARCHIVE_SERVICE_CAPACITY_BYTES=21474836480`) kullanır. Mevcut servis kullanımı ve bekleyen rezervasyonlar bu bütçeden düşülür; bu bir iş başına limit veya ayrılmış fiziksel disk değildir. Sağlayıcı kotası ve eski `.env` dosyası değiştirilmedi; ayar yeni release'in sunucuda korunan environment dosyasındadır.

**6 Ekim 2026 geri dönüş testi kararı:** Kullanıcı, gerçek sunucu yedeğinin ayrı ortamda geri yüklenmesi kabul testi için “Bunun testine gerek yok” dedi. Sağlayıcının tam sunucu imajından restore tatbikatı bu sürümün zorunlu kabul kapsamından çıkarılmıştır; yalnız bu tatbikat için ayrı test ortamı beklenmez. Geri yüklenebilirlik, dosya/veritabanı snapshot tutarlılığı, geri dönüş süresi ve gerçek veri kaybı penceresi testle doğrulanmamıştır; bunlar kabul edilmiş operasyon riski olarak kalır. Bu karar başarıyla yapılmış restore kanıtı, sıfır veri kaybı garantisi veya diğer açık risklerin kabulü değildir. Gerçek Nextcloud/ClamAV, güvenli migration, mevcut kullanıcı/veri korunumu, depolama/kota tutarlılığı ve hata sonrası kurtarma kontrolleri kapsamda kalır.

Production-ready kararı ancak aşağıdaki kapıların tamamı kapandığında verilecektir:

- Açık P0 veya P1 bulgu kalmayacak.
- Production bağımlılık taramasında kabul edilmemiş yüksek/kritik açık kalmayacak.
- Belge erişimi bütün liste, detay, dosya, sayfa, kabul ve yönlendirme uçlarında aynı sunucu tarafı politika motorundan geçecek.
- Dosya baytı, belge sürümü, kota ve Nextcloud/PostgreSQL kayıtları arıza ve eşzamanlılık senaryolarında uzlaştırılabilir olacak.
- Belge işleme kullanıcı tarayıcısına bağlı kalmadan yeniden denenebilir bir sunucu işi olarak çalışacak; zararlı dosya taraması ve karantina uygulanacak.
- Belge türü, dinamik metadata, belge kodu ve ilişkiler yönetilebilir veri modellerine taşınacak.
- Arama ve listeleme sabit 2.000/5.000 kayıt tavanı olmadan veritabanı tarafında sayfalı ve indeksli çalışacak.
- Unit, build/SSR, entegrasyon ve Playwright E2E paketleri temiz ortamda yeşil olacak.
- Gerçek Nextcloud üzerinde yükleme, indirme, sürüm, taşıma, kota ve kurtarma; yapılandırılmış gerçek Gmail/OpenAI kullanılıyorsa bu entegrasyonların kontrollü kabul testleri tamamlanacak.
- Mevcut tam sunucu imajı yedeği ve veri koruma planı korunacak; ayrı ortamda restore tatbikatı 6 Ekim kullanıcı kararıyla zorunlu değildir. Doğrulanmamış geri dönüşün kabul edilmiş operasyon riski, diğer yayın kapılarından ayrı raporlanacak.

## 2. İncelenen kanıtlar

### Kod ve veri modeli

- `prisma/schema.prisma` ve 35 aktif yerel migration; canlıda uygulanmış 16 migration'ın salt okunur envanteri ve dokuz tarihsel migration'ın korunan checksum'ları
- `server/routes/documents.ts`, `server/routes/intake.ts`, `server/routes/contract-reviews.ts`
- `server/services/documents.ts`, `server/services/intake.ts`, `server/services/transfer.ts`
- `server/access/*`, `server/dms/*`, `server/services/audit.ts`
- `server/routes/files.ts`, `server/routes/uploads.ts`, `server/nextcloud/client.ts`
- `app/dms/*`, portal gezinme ve ortak UI parçaları
- Belge birim, entegrasyon ve E2E testleri
- Mimari, güvenlik, DMS, production, backup ve operasyon belgeleri

### İlk baseline sırasında çalıştırılan kontroller

| Kontrol | Sonuç | Kanıt / not |
|---|---|---|
| `npm test` | Geçti | 58 unit testi + production build + SSR HTML testi |
| Production build | Geçti | Vinext beş build aşaması tamamlandı; yalnız upstream deprecation/classification uyarıları var |
| `npm run test:integration` | Geçti | 5 üst seviye senaryo; DMS yetki, yaşam döngüsü ve kullanıcı/alan matrisi dahil |
| `npm run test:e2e` | Çalışmadı | Playwright Chromium ikilisi yerelde kurulu değil; 8 test launch aşamasında hata, 5 test başlamadı |
| `npm audit --omit=dev` | Başarısız release kapısı | 7 production bulgusu: 6 high, 1 moderate; doğrudan `fastify` bulguları dahil |
| Yerel sağlık | Geçti | Portal `200`, API `/readyz` hazır, gömülü PostgreSQL ve Nextcloud test çifti çalışıyor |

E2E sonucu uygulama davranışı hakkında bir başarısızlık kanıtı değildir; fakat tarayıcı paketi gerçekten çalıştırılmadığı için production kanıtı da değildir.

### İyileştirme sonrası güncel kanıtlar

6 Ekim 2026 01:25 Europe/Istanbul tarihinde `a8a1f33` kaynak seviyesinde gerçek Node v22.23.2 ile `npm run check:local` EXIT 0 verdi. 164 unit, iki SSR, iki production portal/CSP, beş API/worker/işlemci sınır testi, altı CLI alt senaryosu ve 61 entegrasyon testi geçti. Standart tarayıcı koşusunda 30 test geçti; ayrı worker moduna taşınmış iki worker ve bir bildirim testi de üçte üç geçti: toplam 33 farklı işlevsel tarayıcı senaryosu. Kilitli Playwright gerçek Chromium tabanlı Opera motorunu kullandı. TypeScript, lint, native production build, Prisma validate ve production dependency audit geçti. ERP uyumluluğu, özel hesap muafiyetleri, 35 migration, archive journal/operator, bounded observer, sürüm fence'li kabul yönlendirmesi ve readonly durum tarihleri bu kaynak seviyesindedir. Kanıt `.local/logs/check-local-node22-final-release.log` içindedir.

İzole yerel şemada gerçek Prisma CLI ile canlıdaki 16 migration'lık geçmişten 35 yerel migration'ı içeren sürüme yükseltme provası ayrıca geçti. Eski 16 uygulanmış migration satırı ve checksum'u, tüm mevcut kullanıcı/ERP eşlemeleri, oturumlar, alanlar, üyelikler, paylaşım bağlantıları, yüklemeler, ZIP arşiv referansları, ayarlar ve işlem kayıtları değişmeden kaldı. `FINALIZING` yükleme ve `REPLACE` politikası korundu; ikinci `migrate deploy` yeni değişiklik üretmedi. Mevcut özel hesap trigger/function/constraint tanımları aynı kaldı. Bu sentetik veriyle yerel uyumluluk kanıtıdır; gerçek sunucu yedeğinin geri dönüş tatbikatı veya canlı deploy değildir. 6 Ekim yeni arşiv journal/operator/special-actor ve geçiş paketindeki altı test geçti; bu değişiklikler son aynı-sürüm tam pakete dahildir.

`npm audit --omit=dev` sıfır bulgu verir; tam dependency audit ise `braces` kaynaklı yedi high zincir kaydı bildirir. API/worker `tsx`, portal `vinext` ile çalıştığı için dev etiketi tek başına runtime kapsamından çıkarma gerekçesi değildir. Vinext/RSC uyumlu çift ve düzeltilebilen transitive paketler güncellendi. Kullanıcı 6 Ekim tarihinde, en geç 20 Ekim 2026 00:00 Europe/Istanbul'da sona eren 14 günlük koşullu risk kabulünü verdi; açık giderilmiş sayılmaz. Ayrıntılı koşullar DMS-P0-01 altında korunur. Yerel test kapısının geçmesi gerçek yayın kabulünün geçtiği anlamına gelmez.

Gerçek Linux x64 Node22.23.2, Nextcloud34.0.2 ve ClamAV Unix socket servis kabulü 6 Ekim 00:56'da ayrılmış sentetik klasörlerde geçti. Küçük/20 MiB CLEAN, EICAR reddi, erişilemeyen scanner fail-closed; bounded liste, PUT/GET/SHA/same-mount MOVE, ZIP koşullu yazım/GET/DELETE kanıtlandı. 01:20'de ikinci gerçek provider kabulü yalnız yeni yerel sentetik DB ile PUT/domain rollback, scoped idempotent recovery, commit edilmiş dosya/makbuz korunumu, tek fiziksel blob observer'ı ve iki gerçek Group Folder arasında MOVE telafisini doğruladı. Observer COMPLETE; bilinen dosya bir, eksik/uyuşmayan/bilinmeyen sıfırdı. Canlı uygulama veritabanı ve kullanıcı belgeleri değişmedi; iki fixture root'u son kontrolde 404 verdi. Ayrıntılar ve atomik olmayan yalnız-test boş klasör temizliği sınırı [gerçek servis kabulünde](real-services-acceptance.md) kayıtlıdır. 20 GiB açık arşiv kapasite bütçesi kullanıcı tarafından yayın planı için seçildi; canlı ayar değiştirilmedi.

Önceki local process-kapanış testindeki `kill EPERM` hatası düzeltildi. Sahip olunan group leader çıktıktan sonraki geçici izin hatası başarı sayılmaz; group gerçekten kaybolana kadar sınırlı sürede yeniden kontrol edilir. Kalıcı izin hatası ve ilk sinyalde izin reddi hata vermeye devam eder. Bu ayrımı üç regresyon testi ve tam kapı doğrular. İlişki UI kontrolü ek upload'larla ortak IP sınırını tüketmez; mevcut 61-belgeli arama corpus'unda 32 ilişkiyi iki, 60 adayı üç sayfada tekrarsız yükler. Production rate limit gevşetilmemiştir.

Genel durum: Onaylanan imhasız profilin yerel geliştirme ve birleşik doğrulaması tamamlandı. Toplam 20 P0/P1 bulguda **18 tamam, bir yayın kabulü kısmi ve bir süreli koşullu risk kabulü** vardır. Bunlar iş yüzdesi değildir. DMS-P0-06'nın yerel uyumluluğu tamamdır; aynı release ile gerçek ERP/proxy/PM2 staging ve bakım/migration/geri dönüş operatör kabulü yapılmış sayılmaz. Deploy, migration ve restart için ayrı yayın yetkisi yoktur. DMS-P0-01 açığı giderilmeden 20 Ekim 00:00'a kadar koşullu kabul kapsamındadır. Fiziksel belge imhası yoktur; sağlayıcı imajından restore tatbikatı kullanıcı kararıyla yapılmayacaktır. Canlı veri kopyası alınmaz. Sunum yerel doğrulama sonrasında tamamlandı; 24 slayt, konuşmacı notları ve gerçek sentetik ekranlarla `1811c7c` yerel commitindedir. Goal'un gerçek yayın kabulü bölümü henüz tamamlanmamıştır.

Önceki `614f2d7` baseline'ı güncel sürüm kanıtı değildir; son birleşik kapının kaynak seviyesi yukarıdaki `a8a1f33`'tür. Test fixture'ları yalnız kendi extraction job/event'lerini seçer ve milisaniye varsayılanını doğruladıktan sonra yalnız kendi işini açıkça due yapar; üretim sıra/lease/retry davranışı test izolasyonu için gevşetilmedi.

Arama fazı 100.000 sentetik kayıtta 50.000 yetkili belgeyi eksiksiz sayar ve 4.000 güvenilir içerik eşleşmesini tavan olmadan bulur. Son tam başarılı koşuda metadata servis araması 753 ms, içerik servis araması 47 ms sürdü; seçici, yetkili sorgunun doğal planında metadata trigram indeksi ve yaklaşık 14 ms execution görüldü. Aynı fixture'daki 50.000 kabul kaydı ve 4.002 bekleyen iş için sayfalama/arama çoklu sorgu paketi 804 ms sürdü. Bunlar tek yerel koşunun ölçümleridir; production SLA veya eşzamanlı yük kanıtı değildir. UI belge ve iş kuyruklarında üç sayfa/geri gezinmeyi 61, kabul kuyruğunda ikinci sayfa ve aramayı 31 gerçek HTTP yüklemesiyle doğrular. DMS query değerleri API request logunda redakte edilir; reverse proxy/APM kabulü ayrı production kapısıdır.

Son export entegrasyon koşusu 50.000 belge ve 4.002 sürümden 42.537.259 byte v1 JSON'u hazırlık+taze yetki kontrolüyle 3.236 ms'de oluşturdu. Ayrı süreçte ölçülen heap artışı 26.267.592 byte (yaklaşık 25,1 MiB), RSS artışı 83.951.616 byte (80,1 MiB) oldu; QA JSON parse ölçümden sonra yapıldı. Yerel bütçe sırasıyla 60 saniye, 96 MiB heap ve 192 MiB RSS artışıdır. Yavaş HTTP istemcisinde ikinci aynı-kullanıcı isteği `429` verir, DB transaction'ı açık kalmaz; aktif hazırlık/aktarım iptali ve yavaş aktarım sırasında API kapanışı özel dosyayı temizler. Tarayıcı E2E'si Envanteri indir bağlantısına tıklayıp gerçek download dosyasını ve v1 içeriğini doğrular. Bu kanıt gerçek production eşzamanlı yükü, disk doluluğu veya hedef pooler/runtime rolü kabulü değildir.

Yeni senaryolar belge yükleyen sayfa kapandıktan sonra içerik aramasını ve Belge Kabul'den departmana otomatik yönlendirmeyi gerçek ayrı worker process ile kanıtlar. Entegrasyon paketi farklı süreçlerde claim, SIGKILL sonrası lease kurtarma, stale token reddi, UTC dışı PostgreSQL saat dilimi, geçici hata/backoff, kilitlenen indirme timeout'u, checksum/EICAR reddi ve kalıcı yönlendirme teslimatını kapsar. Karantinaya dönen sürümün daha önce çıkarılmış metni arama sonucuna sızmaz; geliştirme scanner kanıtı production içerik erişiminde kabul edilmez.

Katalog senaryoları sistem yöneticisi yönetimini, yedi dinamik alan türünün validasyonunu, immutable şema sürümlerini, eşzamanlı revision yarışını, stale/kapalı tür reddini, eski belge pinlerini, açık şema yükseltmesini, rollback ve hassas audit redaksiyonunu kapsar. İzole eski-veri migration testi özel belge/snapshot tür adlarının korunduğunu ve geçmiş JSON'un yeniden yazılmadığını doğrular. Belge Kabul'de zorunlu metadata olmadan otomatik/elle yönlendirme engellenir; tamamlanan alanlar taşımada korunur.

Yerel SIGTERM'de gözlenen orphan sorunu gömülü PostgreSQL paketinin erken exit hook'una bağlıydı; PostgreSQL ayrı alt sürece alınarak veritabanı kapanışı en sona taşındı. Kök CLI'nin hazır portal altında çift SIGTERM, SIGINT/SIGHUP ve iki başlangıç aşamasında iptalinden sonra bildirilen süreçler ve bütün servis portları kapanır; yeniden açılışta ilk DB işareti korunur. Bu kanıt macOS/POSIX yerel testidir; Windows operasyon senaryosu atlanır. API gerçek HTTP yüklemesinden sonra durdurulur; indirmede bekleyen gerçek worker SIGKILL ile öldürülür ve lease süresi DB'de hızlandırılır. Yeni worker aynı işi ikinci denemede tamamlar; yeni API aynı oturum, orijinal dosya, aranabilir içerik, tek sürüm/iş/audit ve idempotent replay'i korur. Üç yakalanabilir sinyalde API `0` ile çıkar ve son erişim reddinin audit kaydı tamamlanır. Kök SIGKILL/host kaybında süreç ağacı temizliği, PM2 ve gerçek servislerle kurtarma kanıtı bu testten çıkarılamaz.

İlişki senaryoları her iki uçta merkezi yetki kontrolünü, DENY/hold/kapalı alan davranışını, yönlü ve yönsüz bağlantıları, eşzamanlı duplicate/döngü yarışını, silinmiş veya görünmeyen hedeflerin sonuç ve cursor'larda gizlenmesini ve soft-remove geçmişinin DB düzeyinde korunmasını kapsar. İki bağlantıyla sınırlandırılmış PostgreSQL havuzunda 20 paralel ilişki yazımı geçti; transaction içindeki yetki sorguları aynı bağlantıyı kullanır. Onaylı belgenin mevcut/yayınlanan sürüm pointer'ları ve snapshot'ı bağlantı eklenirken değişmez. İzole migration eski belge/sürüm verisini korur; iki E2E ilişki oluşturma, ters yönden gezinme/kaldırma ve viewer için gizli hedef/audit redaksiyonunu doğrular. SQL okuma fazında 100k belge/99.999 bağlantı fixture'ında ilk 50k gizli bağlantıya rağmen iki ilişki ve iki aday sayfası son entegrasyon koşusunda toplam 815 ms sürdü (yerel regresyon bütçesi beş saniye). SQL işlem projeksiyonu bütün katalog işlemlerinde on durum, hold, kapalı alan, yönetilen alan ve edit DENY için merkezi `evaluate` motoruyla eşleşti. Kaynağa sonradan uygulanan DENY, eski UUID anchor'ın sorguyla eşleşmesi, modern cursor bağlamı, aday hold/REVIEW/APPROVED ve kapalı alan davranışları da doğrulandı. Bu okuma kanıtı büyük grafikte yazım/döngü kontrolü veya production eşzamanlı yük kabulü değildir.

Tarayıcı doğrulaması açıkça seçilmiş Chromium tabanlı Opera executable'ı ile yapıldı. 390/768/1280px genişliklerde gerçek yükleme ve yönlendirme, manuel klavye sekmeleri, modal odak döngüsü/Escape/geri dönüş ve taşma kontrolü geçti. `.github/workflows/validation.yml` kilitli Chromium bootstrap'ını içerir; uzak CI sonucu ve bütün uygulama erişilebilirlik sertifikasyonu yoktur. Gerçek ClamAV/Nextcloud sentetik servis ve kurtarma kabulü tamamdır. Yerel geliştirme/test kapısı geçmiştir; DMS-P0-06 canlı operasyon kabulü tamamlanmadığı ve DMS-P0-01 yalnız süreli risk kabulünde olduğu için **koşulsuz canlı production-ready kararı verilmez**.

## 3. İlk baseline mimarisi

```text
Tarayıcı
  ├─ FileHub portal / mevcut tasarım sistemi
  ├─ PDF.js + Tesseract.js + Mammoth ile istemci tarafı metin çıkarımı
  └─ HttpOnly oturum + CSRF
       │
       ▼
Fastify API
  ├─ Merkezi auth, rate limit, hata sözleşmesi ve ActivityLog
  ├─ SharedSpace + eski alan izin bitleri
  ├─ RBAC/ABAC politika motoru + birim + rol + vekalet + belge grant'i
  ├─ Document / DocumentVersion / Workflow / Intake servisleri
  └─ Nextcloud WebDAV/OCS adaptörü
       │
       ├─ PostgreSQL: belge kaydı, metadata snapshot, iş akışı, erişim, audit, sayfa metni
       └─ Nextcloud Team Folder: fiziksel dosya baytları ve `.belge-merkezi` sistem klasörü
```

Belge Kabul ikinci bir belge kaydı oluşturmuyor. Kabul alanına yüklenen kayıt aynı `Document` nesnesi olarak sınıflandırılıyor, hedef alana taşınıyor ve yaşam döngüsüne devam ediyor. Bu, hedef mimarinin en önemli prensibiyle uyumludur.

Dosya baytları PostgreSQL'e yazılmıyor. DMS, ortak Nextcloud istemcisini ve aynı Team Folder sınırını kullanıyor; ancak genel dosya gezgini ile DMS arasında ortak bir `File` entity bulunmuyor. DMS dosyaları bütünlük için ayrılmış `.belge-merkezi/<document>/<version_file>` yolunda tutuluyor ve genel dosya rotalarından korunuyor.

## 4. Başlangıç yetkinlik haritası

Durum sınıfları:

- **Mevcut ve kullanılabilir:** Aynen korunacak.
- **Mevcut fakat genişletilmeli:** Temel doğru, production gereksinimi eksik.
- **Mevcut fakat refactor gerekli:** İşlev var; ortak politika, tutarlılık veya ölçek için birleştirilmeli.
- **Eksik:** Yeni domain kabiliyeti gerekli.

| Gereksinim | Durum | Kullanılacak mevcut yapı | Yapılacak iş |
|---|---|---|---|
| Tek kurumsal belge kaydı | Mevcut ve kullanılabilir | `Document` | Kabul ve merkez aynı kaydı kullanmaya devam edecek |
| Fiziksel depolama | Mevcut ve kullanılabilir | Nextcloud client, Team Folder, `DocumentStorage` | Ayrı storage sistemi yazılmayacak |
| DMS sistem klasörü koruması | Mevcut ve kullanılabilir | `assertNotReservedPath` | Regresyon testleri korunacak |
| Kimlik doğrulama / CSRF / oturum | Mevcut ve kullanılabilir | FileHub auth servisleri | Yeniden yazılmayacak |
| Alan sahipliği ve üyelik | Mevcut ve kullanılabilir | `SharedSpace`, `SpaceMember` | DMS politika motoruna girdi olmaya devam edecek |
| Rol bazlı belge erişimi | Mevcut ve kullanılabilir | `AccessRole`, `UserRoleAssignment`, policy engine | Yeni permission engine yazılmayacak |
| Birim/hiyerarşi erişimi | Mevcut ve kullanılabilir | `OrganizationUnit`, kapsamlar | Korunacak ve performans testine alınacak |
| Vekalet / özel DENY / belge grant'i | Mevcut ve kullanılabilir | `AccessDelegation`, override, `DocumentAccessGrant` | Korunacak |
| Görev ayrılığı | Mevcut ve kullanılabilir | workflow + `separationOfDuties` | Negatif E2E kapsamı genişletilecek |
| Append-only audit | Mevcut ve kullanılabilir | `ActivityLog` + DB trigger | DMS alan farkları eklenecek |
| Belge sürümü | Mevcut ve kullanılabilir | `DocumentVersion`, metadata snapshot, immutable released version | Fiziksel/logical sürüm ayrımı açıklaştırılacak |
| Dosya sürümü | Mevcut fakat genişletilmeli | Her yeni dosyada yeni storage path | Fiziksel blob kimliği ve referans/byte hesabı güvenilir hale getirilecek |
| Workflow tanımı | Mevcut ve kullanılabilir | `WorkflowDefinition`, `WorkflowStep` | Yönetim ve versiyonlama kabiliyeti geliştirilecek |
| Approval / reject / return / revise | Mevcut ve kullanılabilir | Workflow motoru ve `DocumentDecision` | E2E ve bildirimlerle tamamlanacak |
| Görüş / not | Mevcut ve kullanılabilir | `DocumentComment` | Sayfalama ve bildirim eklenecek |
| Belge bazlı özel erişim | Mevcut ve kullanılabilir | Document grant API/UI | Hedef kullanıcı veri minimizasyonu gözden geçirilecek |
| Intake → sınıflandırma → yönlendirme | Mevcut fakat refactor gerekli | `IntakeRecord`, `RoutingRule`, aynı `Document` | Tüm liste/yönlendirme erişimi policy motorundan geçirilecek |
| Gmail alımı | Mevcut fakat genişletilmeli | Read-only Gmail adaptörü, deterministik id | Sunucu işi/webhook, secret rotasyonu ve gerçek kabul testi |
| AI sınıflandırma | Mevcut fakat genişletilmeli | Katı JSON, `store:false`, fallback | Gerçek sağlayıcı kabul testi, gözlemleme ve maliyet sınırı |
| Sözleşme incelemesi | Mevcut fakat genişletilmeli | Alıntı doğrulama, sürüm bağı, DOCX taslak | İnsan onayı, veri işleme politikası ve gerçek sağlayıcı testi |
| OCR / metin çıkarımı | Mevcut fakat refactor gerekli | PDF.js/Tesseract/Mammoth ve `DocumentJob` | Dayanıklı sunucu worker'ı; tarayıcı yalnız önizleme/opsiyonel hızlandırıcı |
| Belge türleri | Mevcut fakat refactor gerekli | Kod içi `documentTypes` sabiti | Yönetilebilir `DocumentTypeDefinition` kataloğu |
| Sabit metadata | Mevcut ve kullanılabilir | `Document` kolonları + version JSON snapshot | Çekirdek alanlar korunacak |
| Dinamik metadata | Eksik | Yeni tanım/değer katmanı | Tür bazlı şema, validasyon, indeks politikası, UI form üretimi |
| Belge kod şeması / sequence | Eksik | UUID'den türeyen geçici `BRY-*` numara | Transaction-safe yönetilebilir kod şeması ve sıra |
| Metadata alan geçmişi | Mevcut fakat genişletilmeli | Version snapshot + audit | Alan bazlı old/new diff ve aktör kaydı |
| Belge ilişkileri | Eksik | — | Türlü ve çift yönlü `DocumentRelation` modeli/API/UI |
| RECEIVED / PUBLISHED ayrımı | Mevcut fakat genişletilmeli | Intake status + document workflow | Yaşam döngüsü anlamları netleştirilecek; hard-code yerine workflow semantiği |
| Arama | Mevcut fakat refactor gerekli | `DocumentPage.searchText` + metadata | DB tarafında yetkili, indeksli, cursor/sayfalı arama |
| Listeleme ve envanter | Mevcut ve kullanılabilir | Merkezi SQL policy, cursor ve transaction-local export snapshot | Aday tavanları ve ilişki N+1 okumaları kaldırıldı; production eşzamanlı yük kabulü açık |
| Dosya doğrulama | Mevcut fakat genişletilmeli | Magic byte, DOCX ZIP/makro, boyut sınırı | Antivirüs, karantina ve tarama durumu |
| Büyük dosya / chunk upload | Core'da mevcut, DMS'de kullanılmıyor | Genel upload servisi | DMS sınırı büyütülecekse ortak resumable upload ile entegrasyon |
| Kota | Mevcut fakat refactor gerekli | `SharedSpace.usedBytes` | Fiziksel blob bazlı atomik rezervasyon ve reconciliation |
| Dış sistem telafisi | Mevcut fakat genişletilmeli | Put/move sonrası rollback | Kalıcı outbox/reconciliation işi ve orphan taraması |
| Bildirim | Eksik | UI etkinlik görünümü yalnız audit'e gidiyor | Workflow görev/sonuç bildirim servisi ve tercihleri |
| Saklama kilidi | Mevcut fakat genişletilmeli | `Document.hold` | Retention policy, legal hold sahibi/kanıtı, imha akışı |
| Arşivleme | Mevcut fakat genişletilmeli | Belge status + ortak alan archive worker | Kurumsal saklama/imha ile karıştırılmayacak |
| Production gözlemlenebilirliği | Mevcut fakat genişletilmeli | request id, structured log, health/readiness | DMS metrikleri, kuyruk yaşı, hata oranı, storage drift alarmı |

## 5. Yeniden kullanılacak yapılar

Aşağıdaki bileşenler ikinci kez yazılmayacaktır:

- Kullanıcı, oturum, parola, CSRF, rate limit ve merkezi hata yanıtı.
- `SharedSpace` sahiplik/üyelik/kota sınırı ve Nextcloud Team Folder entegrasyonu.
- `NextcloudClient` WebDAV/OCS sınırı.
- `ActivityLog`, `auditEntry` ve append-only veritabanı trigger'ı.
- `server/access` altındaki default-deny politika motoru, rol, birim, vekalet ve belge grant çözümlemesi.
- `WorkflowDefinition`, `WorkflowStep`, `DocumentDecision` ve mevcut transition servisi.
- Mevcut portal tasarım dili, modal/form/table/empty-state/toast kalıpları ve dosya önizleme.
- Mevcut test yığını, fake Nextcloud ve yerel persona altyapısı.

## 6. Refactor ve çakışma analizi

### 6.1 İki izin dünyası

DMS doğru yönde `server/access` politika motoruna taşınmış olsa da Belge Kabul rotalarının bir bölümü hâlen yalnız eski `Permission` bitlerini ve `getSpaceAccess` katmanını kullanıyor. Bu durum tek bir işlemde hem belge ABAC'ı hem alan bitlerinin farklı sonuç üretmesine yol açabiliyor.

Hedef: Alan erişimi yalnız aday belge evrenini belirlemeli; belge listeleme ve mutasyonları tek `loadDocumentAccess`/policy kararından geçmelidir.

### 6.2 Genel dosya ve DMS dosya yolu

Genel dosya yükleme chunk/resume desteklerken DMS multipart dosyayı belleğe alıp doğrudan `DocumentStorage` ile yazar. Ayrı fiziksel storage kurulmamıştır; aynı Nextcloud kullanıldığı için mimari tekrar sınırlıdır. Yine de checksum, kota rezervasyonu, telafi ve büyük yükleme davranışları iki akışta farklıdır.

Hedef: DMS'in kurumsal kayıt ve immutable sürüm kuralları korunarak ortak upload/transfer primitive'leri çıkarılmalı. `.belge-merkezi` sistem klasörü genel gezgine açılmamalıdır.

### 6.3 İş kuyruğu adı ile gerçek yürütme modeli

İlk baseline'da `DocumentJob` tablosuna rağmen ayrı worker yoktu. Artık production'da ayrı worker SHA-256/byte doğrulaması, tarama ve izole OCR/metin çıkarımını yürütür; lease/retry/dead-letter ve transaction'la kaydedilen kabul yönlendirme outbox'ı vardır. Tarayıcı işleme yalnız geliştirme regresyon modunda kalır. Gmail'den yeni iletileri alma hâlen ekran polling'ine bağlıdır; bu ayrı otomasyon açığı kapanmamıştır.

Hedef: PostgreSQL tabanlı lease/retry/dead-letter davranışlı worker; tarayıcı işleme opsiyonel olmalı.

### 6.4 Sürüm ve fiziksel byte hesabı

Metadata sürümü yeni `DocumentVersion` kaydı açıp aynı `storagePath`'i paylaşabiliyor. Bu doğru bir logical version yaklaşımıdır. Ancak taşıma sırasında tüm version `size` toplamı kullanılırsa aynı fiziksel blob birden fazla kez sayılır.

Hedef: Kota ve taşıma hesabı benzersiz fiziksel `storagePath`/blob üzerinden yapılmalı veya açık bir `DocumentBlob` modeliyle referans sayımı tutulmalıdır.

## 7. Bulgular

### P0 — Release engelleyiciler

#### DMS-P0-01 — Production bağımlılık açıkları

**Durum (2026-10-06): Süreli koşullu risk kabulü.** `fastify` 5.12.5, kontrollü transitive güncellemeler ve scoped override'lar sonrası `npm audit --omit=dev` sıfır bulgu veriyor. Vinext 1.0.1/RSC 0.5.35 native Node profili tam yerel pakette geçti. Tam envanterde `braces <=3.0.3` kaynaklı glob/build/lint zincirinde yedi high kayıt var; [upstream düzeltme yayımlanmamış](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm). Kurulumda dev dependency'ler runtime başlatıcılarını da içerir. Kullanıcı 6 Ekim tarihinde 14 günlük koşullu risk kabulünü açıkça onayladı. Kabul sahibi bu çalışmayı talep eden kullanıcıdır; geçerlilik sonu en geç **20 Ekim 2026 00:00 Europe/Istanbul** (`2026-10-20T00:00:00+03:00`). Açık giderilmiş veya audit temiz sayılmaz; `audit fix --force` ile framework downgrade uygulanmaz.

Kabul yalnız güvenilir kaynak ve kilitli bağımlılıklar ile build/lint yapılması, production başlatıcısının ayrılmış build yolunu kullanması ve mevcut API/worker/portal sınır testlerinin korunması koşuluyla geçerlidir. Güvenilmeyen kaynak, glob kalıbı veya kullanıcı girdisi build/lint zincirine verilemez. Yayımlanmış düzeltme çıktığında kontrollü güncelleme ve tam test kapısı yeniden uygulanır. Süre dolmadan risk yeniden değerlendirilir; süre dolduğunda yeni yayın için düzeltme veya yeni açık yetkili kabul gerekir. Bu karar başka yayın kapılarını kaldırmaz, otomatik uzamaz ve bakımı bize ait bir paket yamasının geliştirildiği anlamına gelmez.

`npm audit --omit=dev`, 6 high ve 1 moderate production bulgusu bildirdi. Doğrudan `fastify` bağımlılığı; doğrulama atlama, malformed URL ile auth sınırı ve header/body validation sınıfında yayımlanmış açıkların etkilenen aralığında.

Kabul ölçütü:

- Fastify ve ilişkili runtime zinciri düzeltilmiş sürüme yükseltilir.
- Lockfile kontrollü değişir; bütün unit/integration/E2E testleri tekrar geçer.
- Kalan bulgular için erişilebilirlik analizi ve süreli risk kabulü yoksa release yapılmaz.

#### DMS-P0-02 — Belge Kabul listeleme belge ABAC'ını atlıyor

**Durum (2026-10-05): Tamamlandı.** Intake listeleme merkezi Subject/policy'nin SQL projeksiyonunu ve soft-delete filtresini kullanıyor. TOP_SECRET reddi, INTERNAL üyelik görünürlüğü, örgüt kapsamlı DENY/geri alma, yetkisiz alan erişimi, atama liste/detay tutarlılığı ve soft-deleted kaydın alan sahibi dahil listelerden çıkarılması entegrasyon testleriyle doğrulanır.

`GET /api/dms/intake/:id`, yalnız alan erişimini denetleyip alandaki ilk 100 `Document` kaydını doğrudan döndürüyor. `loadDocumentAccess`/`canSee` uygulanmadığı için gizlilik seviyesi, kullanıcı DENY istisnası ve belge bazlı kurallar bypass edilebilir. Soft-delete filtresi de yok.

Kabul ölçütü:

- Intake listesi merkezi görünür belge sorgusunu kullanır.
- TOP_SECRET, DENY, üyelik, atama ve soft-delete negatif testleri eklenir.
- Yetkisiz kaydın kimliği, metadata'sı, işleme durumu ve sınıflandırma gerekçesi görünmez.

#### DMS-P0-03 — Zararlı dosya taraması ve karantina yok

**Durum (2026-10-06): Tamamlandı.** `clamd` INSTREAM adaptörü, production'da development modunu reddeden config, scanner kapalı/erişilemezken fail-closed yükleme, sürüm bazlı `MalwareScanStatus`/scanner kanıtı ve CLEAN olmadan indirme/önizleme/OCR/AI/yönlendirme kilidi eklendi. Karantina worker'ı eski taranmamış dosyaları yeniden tarar. Adaptör yalnız kesin null-terminated temiz yanıtı kabul eder; 4 KiB yanıt sınırı, mutlak timeout ve seri socket yazımı uygulanır. TCP ve opsiyonel Unix socket konfigürasyonu 19 hedefli unit senaryosunda doğrulandı; socket hatasında TCP fallback yoktur. Gerçek Linux Node22.23.2/ClamAV Unix socket koşusunda küçük ve 20 MiB temiz içerik, EICAR reddi ve olmayan socket ile fail-closed geçti. EICAR depolamaya yazılmadı, gerçek scanner durdurulmadı. Checksum/karantina/aranabilir metin ve içerik kilitleri yerel entegrasyon testlerinde korunur. [Gerçek motor kabul kanıtı](real-services-acceptance.md) kayıtlıdır; bu test sıfır malware garantisi değildir.

Ortak alan ZIP'i de DMS sınırından geçer: fiziksel dosya bazlı özel manifest, merkezi indirme yetkisi, fresh owner kontrolü, CLEAN/scanner kanıtı ve kaynak SHA-256/byte doğrulaması eklendi. Hazır ZIP'te sonradan getirilen DENY, başka logical version'ın karantinası, alan kapanması, belge taşıma/silme ve sahip değişimi indirmeyi engeller. Bilinmeyen/orphan DMS dosyası bütün paketi başarısız yapar; metadata sürümleri aynı dosyayı çoğaltmaz. Eski ZIP referansları migration'da korunur fakat doğrulanamayan paket yeniden oluşturulmadan indirilemez. Normal ortak dosyanın ZIP'te korunduğu core regresyonu, izole migration, arşiv API entegrasyonu ve gerçek tarayıcı ZIP indirmesi tam `check:local` paketinde geçti. READY ile audit aynı transaction'dadır; enjekte edilmiş audit yazım hatası hazır kaydı geri alır, yayınlanmamış paketi temizler ve başka hazır ZIP'i korur. Kalıcı archive yazım/temizleme journal'ı ve gerçek disk/Nextcloud/ClamAV kabulü bu kanıttan kapanmış sayılmaz.

Magic byte ve DOCX yapısı doğrulaması var; kötü amaçlı PDF, görsel exploit'i veya bilinen malware içeriğini tarayan servis yok. Dosya doğrulamadan sonra doğrudan kalıcı alana yazılıyor ve yetkili kullanıcılar indirebiliyor.

Kabul ölçütü:

- Yüklenen sürüm `QUARANTINED/SCANNING/CLEAN/INFECTED/ERROR` durumlarından geçer.
- Temiz sonucu alınmadan önizleme, indirme, OCR, AI ve yönlendirme yapılamaz.
- EICAR ve scanner-unavailable senaryoları fail-closed test edilir.

#### DMS-P0-04 — Dayanıklı sunucu işleme worker'ı yok

**Durum (2026-10-06): Tamamlandı, yerel kabul ölçütleriyle.** Ayrı `start:dms-worker` süreci, PostgreSQL `SKIP LOCKED` claim, 60 saniyelik lease/15 saniyelik yenileme, fencing token, bounded retry/dead-letter ve checksum doğrulaması uygulandı. Sayfalar/sürüm/audit/kabul outbox'ı atomik yazılır. Gerçek ayrı claim sürecinin SIGKILL edilmesi, eşzamanlı iki süreç, stale token reddi, indirme timeout'u ve kapanan yükleme sayfasından bağımsız belge/kabul E2E testleri geçti. Tam API process replacement, indirmede bekleyen gerçek worker'ın SIGKILL sonrası aynı işi kurtarması ve kök yerel CLI'nin üç yakalanabilir sinyal/başlangıç iptaliyle alt süreçlerini temizlemesi de yerelde doğrulandı. API kapanışında audit drain ve bounded deadline; hazırlanmış PM2 tanımında buna uygun grace süreleri vardır. Toplam job deadline ve 512 MiB V8 child heap sınırı OS sandbox değildir. Uzun MOVE heartbeat, stale sürüm/olay fence, token kaybında telafi ve commit sonrası crash/replay yedi yeni routing alt testiyle son tam pakette geçti. Gerçek PM2/host kesimi yayın operasyon koşuludur; OS sandbox özgün yerel kabul ölçütü değildir. Gerçek imajdan restore tatbikatı 6 Ekim kararıyla kapsam dışıdır; doğrulanmamış geri dönüş kabul edilmiş operasyon riskidir.

OCR/metin çıkarımı tarayıcıya bağlıdır. `DocumentJob` kalıcı görünse de lease alan, retry yapan ve kapanan tarayıcıdan bağımsız worker yoktur. Bu model otomatik Gmail alımı ve üretim SLA'sı için yeterli değildir.

Kabul ölçütü:

- Ayrı worker process; idempotent claim, lease timeout, bounded retry ve dead-letter/error durumu.
- API yeniden başlatma, worker crash ve aynı işin iki worker tarafından alınması test edilir.
- İşlenen metin/version eşleşmesi SHA-256 ile doğrulanır.

#### DMS-P0-05 — Gerçek tarayıcı release kapısı bu ortamda çalıştırılmadı

**Durum (2026-10-06): Tamamlandı, yerel kabul ölçütleriyle.** ERP uyumluluğu sonrası son tam yerel pakette 30 standart ve üç ayrı-worker işlevsel tarayıcı senaryosu ile native üretim CSP testi gerçek Chromium tabanlı Opera motorunda geçti. Yeni owner/department-user akışları üç genişlikte dinamik alan yükleme ve aynı belgeyle yönlendirmeyi, klavye sekmelerini, modal odağını ve mobil taşma kontrolünü doğrular. Kilitli CI Chromium bootstrap tanımlıdır; uzak CI veya bütün uygulama erişilebilirlik sertifikası özgün yerel kabul ölçütü değildir. Arşiv journal, özel hesap ve readonly kabul/yayın tarihleri son tam pakete dahildir.

13 Playwright testinden hiçbiri Chromium eksikliği nedeniyle davranış aşamasına geçemedi.

Kabul ölçütü:

- Kilitli Playwright sürümünün Chromium paketi bootstrap komutuna eklenir.
- 13 test temiz yerel ortamda geçer; trace/screenshot yalnız hata halinde saklanır.
- DMS ve intake için mobile/tablet viewport ile klavye/erişilebilirlik kontrolleri eklenir.

#### DMS-P0-06 — Canlı ERP ve core sürüm farkları korunmalı

**Durum (2026-10-06): Teknik yayın uygulandı; gerçek kullanıcı ERP giriş teyidi bekleniyor.** Başlangıç envanterinde eski SHA üzerinde commitlenmemiş ERP/core değişiklikleri bulundu. Canlıda uygulanmış 16 migration'ın yalnız yedisi yerel zincirle ortaktı; dokuz ek migration ve ERP kimlik/SSO, soft-delete, upload FINALIZING/conflict strategy, session step-up alanları ilk yerel incelemede eksikti. Nextcloud 34.0.2, PostgreSQL 16.14 UTF8 ve aktif ClamAV üzerinde ayrı kabul kontrolleri daha sonra tamamlandı.

Kullanıcı güvenli ERP merge'ini yetkilendirdi. Kaynak snapshot ayrı ignored yerel alana alındı; secret veya canlı veri kopyalanmadı. Yeni structure-only köprü iki başlangıç şemasında sekiz izole migration testiyle doğrulandı; tarihsel dokuz SQL/checksum aktif zincirin dışında korunur. Gerçek ERP HTTP test çiftiyle strict tenant+sub bağı, replay/atomik rollback ve yönetim korumaları geçti. ERP birleştirmesi sonrası tam yerel kod/test kapısı başarılıdır. Canlı16'dan tüm 35 yerel migration'a gerçek Prisma CLI geçiş provası ve ikinci idempotent deploy, tüm eski core kayıtları/ledger/policy tanımlarının korunmasını ayrıca doğruladı. Özel hesap uyumluluğu eklendikten sonraki hedefli dokuz entegrasyon testi de geçti; bu değişikliklerle son tam paket de geçti.

**Kullanıcı kararı:** İki özel hesabın kendisine ait olduğunu bildirdi; mevcut tam ortak-alan erişimi ve log muafiyeti korundu. Bütün runtime `ActivityLog` yazımları aynı transaction client'ını kullanan ortak yardımcıdan geçer; okuma filtreleri geçmiş kayıtları silmeden muaf aktörleri dışlar. Her iki hesap giriş/SSO/yeniden doğrulamada gerçek DB INSERT engeli altında başarılı oldu. Core sanal sahiplik gerçek alan sahibini değiştirmez; DMS merkezi erişim motoruna genel bypass eklenmez. Normal aktörde audit arızası domain transaction'ını geri alır. Muaf aktörün dosya commit'ini doğrulamak için aktör kimliği içermeyen ayrı immutable teknik makbuz kullanılır; PUT ve MOVE kurtarması hash/kota kanıtıyla doğrulandı. Kanıt yokluğu izinli sayılmaz. Geçmiş log silme, genel rol düşürme ve kota yeniden yazımı tekrar çalıştırılmaz; hiçbir legacy trigger kaldırılmamıştır.

Kabul ölçütü: Tenant ile sabit ERP kimlik bağı, replay/eşzamanlı replay ve yerel fallback reddi, DMS/çekirdek negatif testleri, iki şema başlangıcında migration/veri korunumu, kullanıcı/rol/kota/dosya envanteri eşitliği, aynı release SHA ile staging kabulü ve uygulanabilir rollback. `86db259` release'inde Linux build ve dokuz PostgreSQL 16 migration testi, HTTPS/üç süreçli PM2 kabulü, gerçek ClamAV ile 20 MiB belge işleme, açık belge izni ve izin geri alma geçti. Canlı forward migration uygulandı; on core tablonun eski sütun değerleri, 16 eski ledger satırı ve özel hesap SQL politikaları eşleşti. Bağlı yedi alandaki 122 dosyanın metadata/kota envanteri değişmedi. Eski artefact'ın genişletilmiş sentetik şemada çalışması kesim öncesi rollback için doğrulandı; yeni DMS dosyaları yazıldıktan sonra eski uygulamaya kontrolsüz dönüş güvenli sayılmaz. Gerçek ERP üretici sözleşmesi, anahtar ve public URL uyumu sunucuda doğrulandı; kullanıcının kabul ettiği yayın sonrası gerçek kısayol girişi henüz teyit edilmedi. Reset, seed, hesap sync ve log purge yapılmadı.

**6 Ekim canlı veri kararı:** Kullanıcı canlı verilerin kopyalanmasını açıkça reddetti. Gerçek uygulama veritabanı dump/clone/export alınmayacak; yerel kabul veritabanı yalnız yeni sentetik kayıtlar içerir. Bu karar sağlayıcı imajından restore tatbikatı istisnasından ayrıdır. Mevcut salt okunur envanter ve sentetik legacy-ledger migration testleri korunur; gerçek canlı verinin aynı release ile geçiş provası yapılmış sayılmaz. Yayın raporu bu ayrımı ve uygulanabilir maintenance/rollback koşullarını açıkça taşımalıdır.

### P1 — Production öncesi tamamlanması gerekenler

#### DMS-P1-01 — Yönetilebilir belge türü ve dinamik metadata yok

**Durum (2026-10-05): Tamamlandı.** `DocumentTypeDefinition` ve immutable `DocumentTypeSchema` kataloğu; sistem yöneticisi API/UI yönetimi; tür bazlı yedi alan türü, zorunluluk/sınır/seçenek validasyonu; belge/sürüm şema pini ve metadata snapshot'ı uygulandı. Mevcut türlerin boş v1 backfill'i, eski sürüm JSON'unun korunması, yeni zorunlu alanın eski belgeyi bozmaması, açık şema yükseltmesi ve geri alma test edildi. JSONB containment indeksi vardır; dinamik değerler otomatik tam metin aramasına alınmaz. Eski veya yeni şeması hassas alan audit'te redakte edilir. Katalog yazımları revision ve transaction satır kilidiyle korunur; kapalı tür yeni yükleme alamaz, eski belge kendi pinini kullanır. Belge Merkezi ve Belge Kabul aynı form/servisi kullanır. Unit, eski-veri migration, API entegrasyon ve iki katalog E2E testi geçti. Yetkili dinamik filtre ve 100k ana arama kanıtı DMS-P1-04 kapsamında eklendi; diğer listeler ve eşzamanlı yük kabulü açık kalır.

İlk baseline'da belge türleri TypeScript sabitiydi; form alanları bütün türlerde aynıydı. Tür bazlı zorunluluk, şema versiyonu, seçenek listesi veya dinamik alan indeksi bulunmuyordu.

Kabul ölçütü: Versiyonlu belge türü/alan tanımı, sunucu validasyonu, tür bazlı form, snapshot ve migration desteği.

#### DMS-P1-02 — Merkezi belge kod şeması yok

**Durum (2026-10-05): Tamamlandı.** Yönetilebilir kurum varsayılanı/tür kod şemaları, immutable revizyonlar, sabit/tür/departman/UTC yıl/sıra segmentleri, manuel override ve zorunlu gerekçe politikası API/UI'da uygulandı. Render edilmiş namespace bazlı PostgreSQL sayaç ve numara advisory lock'u belge/sürüm/audit transaction'ıyla atomiktir. Aynı namespace şema revizyonu veya padding değişikliğinde sıfırlanmaz; başlangıç alt sınırı yalnız ileri taşır. Yeni numaralar alanlar arasında benzersizdir ve geçmiş numaralar yeniden kullanılamaz. Eski yinelenen numaralar ve snapshot JSON'u migration'da değiştirilmez. Belge/sürüm şema pini, güvenli rollback, 20 paralel yükleme, idempotency, kota/yazım rollback'i, revision yarışı, manuel gerekçe ve yetki kontrolleri geçti. Unit, izole eski-veri migration, API entegrasyon ve iki kod E2E testi tam `check:local` paketinde yeşildir. Canlı veri kopyasında migration provası 6 Ekim kullanıcı kararıyla yapılmaz; gerçek yayın geçişi DMS-P0-06 kapsamında açık kalır. Ayrı ortamda gerçek yedekten restore tatbikatı aynı tarihli kararla zorunlu değildir.

İlk baseline'da boş numara UUID'den `BRY-*` olarak türetiliyordu. Tür/departman/yıl segmentleri ve atomik sıra yoktu.

Kabul ölçütü: Yönetilebilir segmentler, PostgreSQL transaction/advisory lock veya sequence ile çakışmasız numara, manuel override politikası ve concurrency testi.

#### DMS-P1-03 — Belge ilişkileri yok

**Durum (2026-10-05): Tamamlandı.** `DocumentRelation` modeli ve API/UI; yönlü `CONTAINS`, `REFERENCES`, `SUPERSEDES` ve kanonik yönsüz `RELATED` bağlantıları uygulandı. Yazım ve kaldırma iki uçta mevcut `document.edit` iznine bağlı merkezi `manage_relations` kontrolünü kullanır; onaylı belge içeriğini/sürümünü değiştirmez. Hold, kapalı alan ve işlem dışı durumlar engellenir. Aktif duplicate DB kısmi unique indeksiyle, birleşik CONTAINS/SUPERSEDES döngüleri advisory lock ve recursive sorguyla engellenir; REFERENCES/RELATED döngülerine izin verilir. Transaction içi yetki sorguları aynı bağlantıyı kullanır; belge/alan kilitleri ve iki uç revision kontrolü eşzamanlı değişiklikleri korur. Liste/aday cursor'ları görünür sonuçlara bağlıdır; görünmeyen/silinmiş hedefler, gizli toplamlar ve hedef bilgileri audit'e sızmaz. Kaldırma geçmişi immutable soft-remove kaydıyla korunur; yeniden ekleme yeni kayıt üretir. Unit, eski-veri migration, iki bağlantılı havuzda 20 paralel yazım dahil entegrasyon ve iki E2E önceki tam pakette geçti. Okumaların SQL yetki daraltması ve 100k yerel kanıtı DMS-P1-04'te eklendi; production yük kabulü ve fiziksel imha ile ilişki geçmişi uyumu DMS-P1-14 kapsamında açık kalır.

İlk baseline'da prosedür–talimat–form gibi ilişkileri tutan model/API/UI bulunmuyordu.

Kabul ölçütü: Türlü, yönlü/yönsüz ilişki; iki uçta yetki kontrolü; silinmiş/görünmeyen hedefin ifşa edilmemesi; döngü ve duplicate kuralları.

#### DMS-P1-04 — Arama ve listeleme ölçeklenmiyor

**Durum (2026-10-06): Tamamlandı, özgün yerel kabul ölçütleriyle.** Belge Merkezi listesi ve istatistikleri merkezi Subject/katalog politikasının SQL projeksiyonunu kullanır. DENY, bütün kapsamlar, birim hiyerarşisi, eski alan bitleri, gizlilik ve süreli belge grant'leri SQL'de uygulanır; sistem yöneticiliği örtük içerik erişimi vermez. Toplamlar görünür kayıtların tamamından hesaplanır, yalnız 30 satır ve bu satırların sınırlı snippet'ları uygulamaya alınır. Liste, sayfa sayısı uyumluluğunu koruyan kullanıcı/filtreye bağlı cursor kullanır; değişmiş veya görünmez anchor reddedilir. Şirket içi ve kapalı alanlarda detay motoruyla aynı okuma kararı uygulanır.

Metadata, belge sayfası, oluşturan kullanıcı ve departman için `pg_trgm` indeksleri; sıralama ve şema pini indeksleri eklendi. Serbest arama bağımsız indekslenebilir SQL dallarını birleştirir. İçerik yalnız mevcut READY/CLEAN sürümde aranır; production'da ayrıca gerçek ClamAV motor kanıtı gerekir. Metadata ve içerik sonuçlarının eski 2.000/3.000 tavanları, istatistiklerin 5.000 tavanı kaldırıldı. Sahip, departman, proje, firma, etiket, gizlilik, belge/geçerlilik tarih aralıkları ve yedi türde şemaya bağlı dinamik alan filtresi API'de uygulanır; Merkez arayüzü gelişmiş filtreleri ve cursor gezinmesini sunar. Dinamik değerler otomatik serbest aramaya eklenmez.

117 Subject varyantı ve 135 belgeyle SQL/policy karşılaştırması; 100.000 sentetik belge, 50.000 görünür belge, 4.000 güvenilir içerik eşleşmesi, tam istatistik, literal `%`/`_`, Unicode normalizasyonu, eski/yeni şema ayrımı ve UTC dışı cursor/süreli grant testleri geçti. Gerçek yetkili sorgunun doğal `EXPLAIN (ANALYZE, BUFFERS)` planında metadata trigram indeksi doğrulanır; planner zorlanmaz. İki servis araması için yerel regresyon bütçesi ayrı ayrı beş saniyedir; bu production SLA veya eşzamanlı yük kanıtı değildir. İzole migration eski belge, sayfa metni ve sürüm JSON'unu korur.

Belge Kabul ve iş kuyruğu da merkezi yetki projeksiyonuyla SQL'de count/limit uygular; 2.000/5.000 aday tavanları kaldırıldı. Yeni UI 30 kayıtlı, kullanıcı/kuyruk/alan/filtre/boyuta bağlı FIFO cursor kullanır; eski API şekilleri ve 100 kayıtlık sayfa boyutu korunur. Yetki iptali/expiry ve DENY sayıları anında daraltır; silinen/taşınan/tamamlanan anchor reddedilir. Aktif lease, INFECTED sürüm, edit DENY ve kapalı alan iş özeti yeniden işleme seçeneğini kapatır. 100k fixture'da 50k kabul ve 4.002 iş; API uyumluluk/gizlilik/cursor; gerçek tarayıcı gezinmesi test edildi. FIFO migration eski belge/iş satırlarını korur. Gmail tarayıcı fallback'i yalnız o alımın belge kimliklerini işler; ilk 100 kabul kaydını taramaz.

JSON envanter SQL yetkili kimlikleri transaction-local indeksli tabloda belirler; 5.000 aday tavanı ve eski bellek policy filtresi kaldırıldı. 25 satırlık batch'lerle özel dosyaya yazım ve HTTP stream v1 biçimini korur; sürüm/metadata/tarih/byte alanları aynı sözleşmeyle aktarılır, storage path/metin sayfaları dışa verilmez. Taze oturum/yetki ve belge güvenlik bağlamı kontrolü değişimde `409` verir; audit yazımı başarıyla tamamlanmadan dosya gönderilmez. 512 MiB dosya/128 KiB satır, iki global/bir kullanıcı export'u, DB ve istek süre limitleri vardır; taşma eksik manifest yerine açık hata üretir. 100k fixture'da 50k belge ve 4.002 sürüm ayrı heap sınırlı süreçte eksiksiz JSON olarak doğrulanır. Gerçek yavaş HTTP istemcisi, boşaltılmış DB transaction'ı, hazırlık/aktarım iptali ve `preClose` temizlik testleri; doğrudan grant, DENY/expiry, gizlilik değişimi, oversized eski snapshot ve DB audit arızası testleri eklendi. SIGKILL sonrası POSIX açılış temizliği canlı/işaretsiz klasörlere dokunmaz. Runtime TEMP yetkisi, pooler ve özel geçici disk kabulü production runbook'ta ayrı koşullardır.

> **18 Kasım 2026 notu:** Envanter artık JSON değil, okunabilir PDF tablo olarak indirilir. Yukarıdaki yetki, iki aşamalı görünürlük, audit, slot ve geçici dosya güvenceleri korunur; v1 JSON biçimi ve 128 KiB satır sınırı kaldırılmıştır. Güncel sözleşme: [PDF envanter aktarımı](development.md#pdf-envanter-aktarımı).

İlişki listesi ve aday araması aynı Subject/katalog SQL projeksiyonunu LIMIT'ten önce uygular; hedef başına guard ve sürüm yükleme kaldırıldı. Liste iki incident indeks dalını, aday araması mevcut metadata trigram ifadesini ve literal başlık/numara daraltmasını kullanır; yeni migration gerekmez. Kaynak belge transaction içinde tekrar yetkilendirilir. 30 bağlantı/20 aday sayfa sınırları, eski UUID anchor doğrulaması ve kullanıcı/kaynak/endpoint/sorguya bağlı modern cursor uygulanır. İşlem projeksiyonu merkezi katalog ile policy'nin hold/kapalı alan kümelerini paylaşır; ayrı rol veya permission deposu yoktur. 100k belge/99.999 bağlantı, yoğun gizli-prefix, taze kaynak DENY ve aday durum testleri geçti.

**Yerel kabul dışındaki koşullar ve genişletmeler:** UI dinamik filtreleri seçilen türün güncel şemasını açıkça pinler; geçmiş şema filtreleri API'de desteklenir, UI'da ayrı geçmiş şema seçimi yoktur. Canlı veriyi kopyalamadan yapılacak gerçek yayın indeks kabulü, eşzamanlı yük/latency bütçesi, büyük ilişki grafiğinde yazım/döngü kontrolü, DB resource limitleri ve export geçici disk/pooler kabulü ayrıca açıktır. Process-kapanış regresyonu düzeltildi ve tam yerel paket yeniden geçti.

Kabul ölçütü: Yetki adaylarını SQL'de daraltan sorgu, cursor pagination, `pg_trgm`/FTS indeksi, metadata/dinamik alan filtreleri ve 100k sentetik belge performans bütçesi.

#### DMS-P1-05 — Kota ve fiziksel byte tutarlılığı

**Durum (2026-10-06): Tamamlandı, yerel ve ayrılmış gerçek servis kabulüyle.** Fiziksel yol bazında byte hesabı, alanlar için sabit kilit sırası ve kalıcı PUT/MOVE kota rezervasyonları vardır. Çekirdek resumable upload ile DMS aynı reservation sınırını kullanır; duplicate completion ve eski refresh'in sayacı ezmesi engellenir. Operatör fiziksel hash/referans ve provider kullanımını denetleyerek gerekçeli, audit'li mutabakat yapabilir. SIGKILL/gecikmiş sonuç/rollback ve eşzamanlı kota testleri tam yerel pakette geçti. Strict başarılı WebDAV quota kanıtı zorunludur; eksik kullanım sıfır sayılmaz. Yeni beş dakikalık, OCR'dan bağımsız observer 10 alanlık adil cursor ile fiziksel kullanım/referans farkını değişmez teknik kanıta kaydeder; otomatik sayaç onarmaz veya dosya silmez. Hedefli Node v22.23.2 testi fairness/lease, tekilleştirme, eksik/uyuşmayan/kayıtsız dosya, aktif işlem, değişen/eksik sağlayıcı kanıtı, limit ve immutable kayıtları doğruladı. Büyük alanlarda sınırlı tarama TRUNCATED/INCOMPLETE olarak raporlanır; tam envanter varsayılmaz. Gerçek Group Folders kota protokolü, tek blob observer'ı ve PUT/MOVE telafisi ayrılmış sentetik fixture'larda geçti; açık servis bütçesi 20 GiB seçildi. Son tam yerel paket yeşildir. Bu, bütün canlı alanların tam byte mutabakatı veya büyük/eşzamanlı host yük garantisi değildir.

İlk baseline bulgusu: Kota kontrolü write öncesi atomik rezervasyon değildi. Departman transferinde bütün `DocumentVersion.size` değerleri toplanıyor; aynı `storagePath`'i paylaşan metadata sürümleri fiziksel byte'ı tekrar sayabiliyordu. Eşzamanlı yüklemeler de limiti aşabiliyordu.

Kabul ölçütü: Benzersiz blob hesabı, atomik rezervasyon/commit/release, negatif sayaç engeli, periyodik Nextcloud reconciliation ve concurrency testleri.

#### DMS-P1-06 — Sürüm sıra üretimi yarışa açık

**Durum (2026-10-05): Tamamlandı.** `appendVersion` önce revision koşullu belge güncellemesiyle satır kilidi alıyor, sonra `max(sequence)+1` üretiyor. Paralel iki metadata yazımından yalnız birinin sürüm bıraktığı ve diğerinin `DOCUMENT_CHANGED` döndürdüğü entegrasyon testi var.

Yeni sequence `count + 1` ile hesaplanıyor. Eşzamanlı iki yazım unique constraint'e çarpar ve mevcut hata eşlemesi bunu yanlışlıkla belge numarası çakışması olarak raporlayabilir.

Kabul ölçütü: Transaction-safe sıra üretimi; P2002 hedef constraint'e göre doğru hata; paralel sürüm testi.

#### DMS-P1-07 — Metadata audit alan farklarını eksiksiz taşımıyor

**Durum (2026-10-05): Tamamlandı.** `DOCUMENT_METADATA_UPDATED` bütün değişen çekirdek ve dinamik metadata alanlarını old/new olarak taşıyor; serbest metin not değerleri audit logunda redakte edilip yalnız uzunlukları kaydediliyor. Dinamik alanın eski/yeni şemalarından biri hassassa değerler redakte edilir; hassaslık kaldırılması eski değeri açmaz. Unit ve şema yükseltme entegrasyon testleri eklendi.

Version snapshot'ları karşılaştırılabilir; ancak `DOCUMENT_METADATA_UPDATED` audit metadata'sı yalnız önceki başlık, tür ve gizliliği açıkça yazıyor. Proje, firma, tarih, geçerlilik, etiket, not ve gelecekteki dinamik alanlar için doğrudan old/new diff yok.

Kabul ölçütü: Hassas veri redaksiyon politikasına uygun alan bazlı diff; aktör, zaman, eski/yeni değer, version ve reason sorgulanabilir.

#### DMS-P1-08 — Kalıcı reconciliation/outbox yok

**Durum (2026-10-06): Tamamlandı, yerel ve ayrılmış gerçek servis kabulüyle.** Transactional `DmsOutbox` yanında kalıcı `StorageOperation` PUT/MOVE journal'ı, lease/token, recovery döngüsü ve inspect/recover/retry/resolve aracı vardır. Belirsiz sonuçta referanslı dosya korunur ve reservation bırakılmaz; gecikmiş provider PUT/MOVE tekrar kontrol edilir. Başlangıç/30 saniyelik bounded döngü uzun OCR'dan bağımsızdır. SIGKILL PUT/MOVE, belirsiz/gecikmiş sonuç, cross-FileHub kota ve audit'li operatör çözümü tam pakette geçti. ZIP için ayrı `ArchiveObjectOperation` servis rezervasyonu, immutable yayın/kurtarma makbuzları, fenced lease/heartbeat ve SQL-first iptal/expiry eklendi. Altı hedefli test yayın–kurtarma yarışı, gerçek child SIGKILL, belirsiz PUT rezervasyonu, audit rollback, kanıtlı conditional cleanup ve özel hesapta aktörsüz teknik kanıtı doğruladı. Legacy veya başka READY referansına bağlı dosya korunur. Tenant alanları genelinde bounded, read-only kullanım/orphan gözlemi ve durable cursor/run/immutable evidence eklendi; büyük alanlarda eksik tarama açıkça işaretlenir. Node v22.23.2 hedefli doğrulamada yeni observer ve 35 migration'a eski ledger korunarak geçiş geçti. Gerçek provider PUT rollback/idempotency, commit makbuzu koruması, bounded observer ve cross-mount MOVE telafisi geçti; ZIP/observer sonrası aynı sürüm tam yerel kapısı yeşildir. Gerçek imajdan restore tatbikatı 6 Ekim kararıyla zorunlu değildir.

Nextcloud put/move sonrası DB transaction hatasında best-effort rollback yapılıyor. Rollback de başarısız olursa yalnız log oluşuyor; orphan dosyayı veya eksik DB kaydını otomatik uzlaştıran kalıcı iş yok.

Kabul ölçütü: İşlem/outbox kaydı, idempotency key, reconcile worker, orphan raporu ve arıza enjeksiyon testleri.

#### DMS-P1-09 — Workflow bildirim altyapısı yok

**Durum (2026-10-05): Tamamlandı, uygulama içi bildirim kapsamıyla.** Mevcut `DmsOutbox`, merkezi yetki motoru, oturum/CSRF ve `ActivityLog` yeniden kullanılır. Workflow transaction'ı atama, inceleme, kontrol, onay görevi ve onay/iade/ret sonucunu kalıcı olayla birlikte kaydeder. Terminal processing hatası aynı fencing transaction'ında olay üretir; geçici hata, stale token veya düzelmiş/eski sürüm bildirim üretmez. Son denemede ölen worker'ın lease temizliği de hata olayını kaydeder. Olay ve receipt'lerde belge başlığı, karar gerekçesi veya çıkarılan metin kopyalanmaz.

Worker teslimatı `SKIP LOCKED` ve kullanıcı UUID cursor'ıyla en fazla 50 alıcıyı tek transaction'da işler. Receipt, cursor ve durum birlikte commit olur; `(eventId,userId)` tekilliği replay'i korur. Kullanıcı aktifliği, güncel belge erişimi, mevcut görev/iş akışı adımı izni, görev ayrılığı ve kategori tercihi teslimatta denetlenir. Hatalı payload doğrudan dead-letter olur; DB hatası bütün partiyi geri alır, sabit hata koduyla bounded backoff/dead-letter uygular. Başarılı parti ardışık hata sayacını sıfırlar; farklı worker ilerlemişse başarısız eski parti onun cursor'ını değiştirmez. E-posta gönderimi bu kapsamda yoktur.

Süre hatırlatması UTC bugün ile yedi gün sonrası arasında, tarih başına bir kez hazırlayana/mevcut görevliye üretilir. Scheduler en fazla 50 belgeyi işler; boş parti sonrası 60 saniye bekler, bir sonraki worker döngüsünde yeniden tarar. Değişen/geçmiş bitiş tarihi, iptal/arşiv/ret ve silinen belge gecikmiş teslimatı geçersiz kılar. Hatalı eski tarih ayrı sabit dead-letter işaretiyle kuyruğun önünü kapatmaz. Bu metadata hatırlatması retention veya imha yetkisi değildir.

Üst çubuk gerçek okunmamış sayısını gösterir. Bildirim merkezi 30'luk cursor sayfası, okunmamış filtresi, idempotent okundu işlemi, mevcut belge detayına geçiş ve iş akışı/processing/hatırlatma tercihlerini sunar. Liste/sayaç, güncel merkezi SQL görünürlüğünü sayım ve sayfalama öncesinde uygular; yetkisi kaldırılmış belge eski receipt üzerinden ifşa olmaz. Başkasının okundu durumuna erişim 404, CSRF'siz değişiklik 403 döner; tercih güncellemesi mevcut audit'e yazılır. Dialog viewport'a portal ile taşınır; sticky header modalın yüksekliğini sınırlandırmaz.

Kanıt: rollback, eşzamanlı/replayed teslimat, 57 yetkili alıcıyla 50-user sınırını aşma, 61 belgelik eşzamanlı expiry partileri, DENY/disabled/üyelik geri alma, kullanıcıya bağlı cursor, terminal/stale processing, poison/dead-letter ve eski-veri migration entegrasyonları geçti. Gerçek departman workflow'unda inceleme/kontrol/onay/iade ve sonuç alıcıları doğrulandı; ret ve gecikmiş onay görevi ayrıca geçti. Gerçek ayrı worker E2E'si receipt, okundu, belge açma, tercihler ve erişim geri almayı; 390px viewport, Tab/Shift+Tab döngüsü, Escape ve odağın bildirim düğmesine dönüşünü doğrular. Uzak metrik/alarm kurulumu, genel mobil/erişilebilirlik ve storage/retention kabulü bu maddeden kapanmış sayılmaz.

Başlangıçta atama, inceleme, onay, iade, ret, süre yaklaşımı ve processing hatası için kullanıcı bildirimi üreten domain event/notification sistemi yoktu. Üst çubuktaki bildirim eylemi etkinlik ekranına gidiyordu.

Kabul ölçütü: Transactional outbox tabanlı uygulama içi bildirim; okundu durumu, tercih, tekrar engeli ve hedef kullanıcı yetki kontrolü. E-posta daha sonra adaptör olabilir.

#### DMS-P1-10 — Belge yaşam döngüsü anlamları eksik

**Durum (2026-10-05): Tamamlandı.** Intake yüklemeleri `receivedAt`, onay/yayın olayı `publishedAt` taşıyor; yayınlanan sürüm mevcut `releasedVersionId` ile açıkça korunuyor. Böylece yeni durumlar eklemeden RECEIVED/PUBLISHED raporlanabilir.

Intake `PENDING/NEEDS_REVIEW/ROUTED`, belge ise doğrudan `DRAFT` başlıyor; onay sonrası ayrı `PUBLISHED` semantiği yok. Talep edilen RECEIVED ve PUBLISHED kavramları raporlanamıyor.

Kabul ölçütü: Durum patlaması yaratmadan workflow aşama/olay semantiği tanımlanır; gerekiyorsa `receivedAt`, `publishedAt` ve yayınlanan version açık tutulur.

#### DMS-P1-11 — Departman kurulumu platform yönetişimine bağlı değil

**Durum (2026-10-05): Tamamlandı.** Kurulum endpoint'i `requireSystemAdmin` ile merkezi yönetime bağlandı ve normal kullanıcı için 403 negatif entegrasyon testi eklendi.

`POST /api/dms/departments` her authenticated kullanıcı için açıktır; kota/alan limiti dışında merkezi organizasyon yetkisi istemez. Kurumsal birim ve varsayılan routing kurulumu platform konfigürasyonudur.

Kabul ölçütü: Sistem yöneticisi veya açık `department.manage` izni; mevcut alan sahipliği ayrı kalır; negatif test.

#### DMS-P1-12 — DMS upload tüm dosyayı API belleğine alıyor

**Durum (2026-10-05): Tamamlandı, 20 MiB production sınırıyla.** Production'da daha yüksek `DMS_MAX_DOCUMENT_BYTES` başlangıçta reddedilir; büyük/resumable DMS yükleme desteği iddia edilmez. Oluşturma ve yeni dosya sürümü API process başına aynı iki slotu paylaşır. Kimlik/CSRF ve FIFO admission multipart buffering'den önce çalışır; varsayılan 32 bekleyen istek ve beş saniye bekleme sınırı vardır. Taşma/süre aşımı `429` ve `Retry-After: 1` üretir. Gövde alımı iki dakikayla sınırlıdır. Gövde iptali, parser/validasyon/depolama hatası ve kapanış slotları geri kazandırır; depolama/DB işlemi sırasında istemci kopması işlemin tamamlanmasından önce kapasiteyi açmaz. Nextcloud tek PUT, mevcut streaming primitive'i ve 64 KiB byte view'larıyla tam dosya kopyalarından kaçınır; ortak chunk upload değiştirilmez.

Ayrı 192 MiB V8 heap'li gerçek API process testinde 20 eşzamanlı HTTP isteğinin her biri 20.971.520 byte taşır; en fazla iki eşzamanlı WebDAV PUT gözlenir. Son koşuda batch ve ek sürüm/hata/boyut kontrolleri 2.788 ms, RSS artışı 146.980.864 byte (yaklaşık 140,2 MiB), heap artışı 3.696.576 byte (3,5 MiB), peak RSS 363.806.720 byte (347,0 MiB) oldu. Regresyon bütçesi 256 MiB RSS artışı ve 96 MiB heap artışıdır. Ölçüm istemci, test storage ve build process'lerini dışarıda tutar; API multipart, dosya doğrulama, scanner, DB ve fetch'i kapsar. Testler yeni sürümün tam byte/SHA-256 eşleşmesini, depolama hatasında kota rollback'ini, 20 MiB + 1 byte için storage yazımı olmadan `413` ve sonraki başarılı yüklemeyi doğrular. FIFO/queue overflow, timeout/abort, parser hatası, istemci koparken sürmekte olan storage ve kapanış davranışları gerçek HTTP unit senaryosuyla kapsanır. Bağımsız Nextcloud fixture'ı ortak test yığınının klasör kimliği aralığını kullanmaz.

Bu kanıt yerel HTTP DMS yükleme sınırınadır; gerçek ClamAV/Nextcloud, proxy buffering, karma export/OCR/Gmail yükü, replica toplamı veya OS kaynak limiti için production kanıtı değildir. Storage kilitlenmesi ve belirsiz dış yazım sonucu DMS-P1-08'in açık kapsamındadır. Kaynak ayarları ve sınırlar production runbook'tadır.

Multipart `toBuffer()` mevcut 20 MB limitle kontrollü olsa da ölçek ve gelecekteki büyük belge hedefi için genel chunk upload ile farklı davranır.

Kabul ölçütü: Limit 20 MB kalacaksa eşzamanlılık/RSS bütçesi ölçülür. Limit büyüyecekse ortak chunk/resume primitive'i ve checksum finalize akışı kullanılır.

#### DMS-P1-13 — Gerçek dış servis kabul testleri yok

**Durum (2026-10-05): Tamamlandı, kullanılmayan servislerin kapalı production profili için.** İnceleme, sınıflandırma ve Gmail için ayrı deployment opt-in bayrakları varsayılan `false` olur; credential veya kayıtlı UI tercihi tek başına bağlantıyı açmaz. Production inceleme/sınıflandırma opt-in'ında sunucu anahtarı, Gmail'de tüm OAuth/mailbox/intake alanları başlangıçta doğrulanır. Production kullanıcı anahtarıyla inceleme başlatma yolu kapatıldı. Ortak capability helper'ı API, worker'ın kullandığı sınıflandırma servisi ve UI'da aynı kapalı kararı üretir; kapalı Gmail adaptörüne secret aktarılmaz. Yeni inceleme/anahtar formu gizlenir; Gmail alım/otomatik kontrol devre dışıdır. Yetki/CSRF kontrolleri ve inceleme geçmişi korunur.

Beş unit testi varsayılanlar/bağımsız opt-in/config reddini kapsar. Production modunda gerçek PostgreSQL ve yerel storage test çiftiyle API senaryosu, tam sentetik credential ve `aiClassification=true` varken disabled inceleme/Gmail/kural sınıflandırmasının sıfır dış ağ çağrısı yaptığını; kullanıcı anahtarının bayrağı aşamadığını, inceleme/import kaydı veya Gmail imleci bırakmadığını, kimlik/CSRF ve admin için özel içerik gizliliğini doğrular. Açık profilde ağ yerine sentetik yanıtlar kullanılır: sunucu anahtarı, sınıflandırma tercihi, OAuth hata/imleç koruması ve kapatılan profilde geçmiş okuması test edilir. JSONB alan sırasına bağlı ücretli inceleme replay hatası alan bazlı profil eşitliğiyle düzeltildi; aynı istek ikinci sağlayıcı çağrısı yapmaz, değişen profil `409` alır. Belge ve kabul E2E'lerine kapalı durum/anahtar/eylem kontrolleri eklendi; tam `check:local` geçti. Yeni migration gerektirmez.

Gerçek OpenAI/Gmail hesabı, quota, rotasyon/expiry, timeout ve veri politikası kabulü **yapılmadı**. Bayrakları gerçek kullanım için açmadan staging kabulü zorunludur; sentetik opt-in testi bu yetkiyi vermez. `store:false` ZDR garantisi olarak sunulmaz; [güvenlik](security.md) ve [kapalı profil runbook'u](production.md#opsiyonel-dış-servislerin-kapalı-profili) bu sınırı açıklar. Gmail server scheduler/Pub/Sub yalnız gerçek açık profil için halen ayrı kabul işidir. Bu madde gerçek Nextcloud/ClamAV veya kaynak kabul kapılarını kapatmaz. Restore tatbikatına ilişkin ayrı 6 Ekim kullanıcı kararı geçerlidir.

Kabul ölçütü: Özellik kullanılacaksa ayrı staging credentials ile opt-in smoke; kullanılmayacaksa production'da açıkça disabled ve UI buna göre kapalı.

#### DMS-P1-14 — Saklama ve imha politikası tamamlanmamış

**Durum (2026-10-06): Kullanıcının kabul ettiği fiziksel imhasız yayın profili için tamamlandı.** Tür başına yönetilebilir politika, immutable kural sürümleri, başlangıç ölçütü (oluşturma/kabul/yayın/belge tarihi), açık gün süresi veya süresiz saklama, 2–5 farklı onaylayan kuralı, varsayılan-kapalı yeni politika ve alan sahibinin revision/gerekçe koşullu belge bağlantısı eklendi. Bağlama UTC gün başlangıcını sabitler; politika güncellemesi, kapatma veya metadata değişimi eski pini sessizce değiştirmez. Legacy belgeler migrate edilirken atanmamış kalır. Hold altında ve kapalı alanda bağlama reddedilir; yönetici katalog yetkisi belge yetkisi değildir.

Salt okunur rapor merkezi SQL görünürlüğünü sayım ve 30 kayıtlık cursor'dan önce uygular. Hold önceliği, süresiz saklama, tür değişikliği, eksik başlangıç, süre, aktif durum, bekleyen iş ve kapalı alan nedenleri gösterilir. Süresi dolmuş arşiv/iptal yalnız inceleme adayıdır. Unit, izole eski-veri/constraint/immutable migration ve gerçek dosya/kota korunumu, paralel şema/pin yarışı, yetki geri alma/cursor entegrasyonları geçti. Gerçek tarayıcı yönetici kuralını, sıradan alan sahibinin açık bağlantısını, eski sürümün korunmasını, süresiz saklama ve hold önceliğini doğruladı. Bütün saklama senaryoları son başarılı tam `check:local` paketinde doğrulandı.

Farklı gerçek kullanıcıların onay süreci ve immutable inceleme kanıtı tamamlandı. Talep eden kendini onaylayamaz; vekalet farklı kişi sayılmaz, yetki/politika/revision/hold/aktif iş değişikliği eski incelemeyi geçersiz kılar. Son karar, dosya hash'li manifest ve audit tek transaction'dadır; enjekte edilmiş audit hatası hepsini geri alır. Migration/entegrasyon ve gerçek iki-onaylayan tarayıcı akışı son tam pakette geçti. Fiziksel imha her yanıt/UI'da kapalıdır; executor, deployment bayrağı veya silme endpoint'i yoktur. İnceleme kanıtı imha tutanağı değildir. Bu madde onaylanmış imhasız profilin kabulüdür; aktif belge imhası veya ZIP/yedeklerden silme kabiliyeti olarak sunulamaz. ZIP nesne tutarlılığı DMS-P1-05/P1-08 ve ilgili yayın kapılarında ayrıca doğrulanacaktır. Gerçek sunucu imajından restore tatbikatı 6 Ekim kararıyla zorunlu değildir; doğrulanmamış geri dönüş kabul edilmiş operasyon riskidir.

**Kurum kararı:** 5 Ekim tarihinde onaylanmış saklama süreleri ve imha kuralları olmadığı, politikaların yönetimden tanımlanabilir olması istendi. 6 Ekim tarihinde kullanıcı açıkça **“Evet, bu sürüm fiziksel imha yapmasın”** diyerek dosyaları koruyan yayın kapsamını kabul etti. Fiziksel belge imhası bu sürüm için geliştirilmeyecek veya etkinleştirilmeyecektir. Kurumsal süre veya yasal kural geliştirme sırasında varsayılmayacaktır.

Başlangıçta `hold` silme/iptal/arşivi sınırlıyordu; retention class, süre başlangıcı, otomatik imha adayı, iki kişi onayı ve imha kanıtı yoktu.

Kabul ölçütü: Kurumun tanımlayabileceği politika modeli, legal hold önceliği, dry-run raporu, farklı kişilerin incelemesi ve dosya/yedek silmeyen sürüm sınırının kod, UI ve kanıt kayıtlarında açık olması.

### P2 — Kalite ve sürdürülebilirlik

- Intake listesi 100 kayıtla sınırlı ve server-side pagination/filter yok.
- Belge activity ve comment listeleri sırasıyla 100/200 kayıtla sınırlı; cursor pagination yok.
- `/api/dms/users` bütün aktif kullanıcıları her authenticated kullanıcıya listeliyor; data minimizasyonu ve scope gerekir.
- Workflow/type yönetiminin yönetim UI'sı ve değişiklik audit'i tamamlanmalı.
- DMS metrikleri: queue age, processing error, OCR süre/başarı, routing confidence, storage drift, OpenAI/Gmail hata ve maliyet göstergeleri eksik.
- Erişilebilirlik otomasyonu ve dar ekran DMS senaryoları genişletilmeli.
- Vinext upstream deprecation ve route classification uyarıları release notunda izlenmeli.
- Audit log append-only trigger güçlü bir uygulama kontrolüdür; DB superuser/WORM/tamper-evidence sınırı risk politikasında açıkça belirtilmelidir.

## 8. Önerilen hedef mimari

```text
FileHub Core
  Auth / Users / SharedSpace / Membership
  Nextcloud Storage Primitives
  Central Policy Engine
  ActivityLog + Transactional Outbox
  Upload / Checksum / Quota Reservation
             │
             ▼
DMS Domain
  Document ── DocumentVersion ── DocumentBlob
      │             │
      │             ├─ ExtractedPage / ProcessingJob / ScanResult
      │             └─ Immutable metadata snapshot
      ├─ DocumentTypeDefinition / FieldDefinition / FieldValue
      ├─ DocumentCodeSchema / Sequence
      ├─ WorkflowDefinition / Decision / Comment / Notification
      ├─ DocumentRelation
      └─ IntakeRecord / Classification / Routing
```

Temel sınırlar:

- `Document`, kurumsal kayıt olmaya devam eder; fiziksel dosyanın kendisi değildir.
- `DocumentBlob`, eklenirse ikinci storage değildir; Nextcloud path, hash, MIME, byte ve scan durumunun tek fiziksel referansıdır.
- `DocumentVersion`, file/blob + metadata şeması/değerleri + workflow durumunun immutable snapshot'ıdır.
- Intake aynı `Document` kimliğini taşır; routing yeni belge yaratmaz.
- Bütün kararlar merkezi policy engine'den geçer; UI yalnız sunucunun döndürdüğü action listesini yansıtır.
- Audit iş geçmişidir; notification kullanıcı işi, outbox ise güvenilir teslim mekanizmasıdır. Aynı tablo farklı amaçlar için zorlanmaz.

## 9. Veri modeli genişletme yaklaşımı

Yeni tablolar yalnız gerçekten eksik domain kavramları için eklenmelidir:

Katalog fazında `DocumentTypeDefinition` ve `DocumentTypeSchema` uygulanmıştır; alan tanımları immutable şemada doğrulanmış JSON, değerler `Document.dynamicMetadata` JSONB ve mevcut sürüm metadata snapshot'ındadır. Ayrı alan/değer tabloları oluşturulmamıştır. Aşağıdaki liste ilk hedef alternatiflerini içerir; kalan modeller yalnız ilgili bulgunun gerekçesiyle eklenir.

- `DocumentTypeDefinition`, `DocumentFieldDefinition`, `DocumentFieldOption`
- `DocumentMetadataValue` veya doğrulanmış JSONB + seçici indeks stratejisi
- `DocumentCodeSchema`, `DocumentSequence`
- `DocumentBlob`, `DocumentScan`
- `DocumentRelation`
- `OutboxEvent`, `Notification`

Migration sırası expand/contract olacaktır:

1. Yeni nullable tablo/kolonlar ve geriye uyumlu okuma.
2. Mevcut hard-coded türlerin seed/backfill'i.
3. Dual-read veya doğrulanmış backfill raporu.
4. Yeni yazma yoluna geçiş.
5. Eski sabit alanların kaldırılması ancak ayrı release ve doğrulanmış backup sonrasında.

Uygulanmış migration dosyaları değiştirilmeyecektir.

## 10. Uygulama programı

### Faz 0 — Güvenli baseline ve release kapısı

- [x] DMS-P0-01 için 6 Ekim kullanıcı kararıyla 14 günlük koşullu risk kabulü kaydedildi; açık sürüyor, son tarih 20 Ekim 2026 00:00 Europe/Istanbul.
- [x] DMS-P0-02 intake ABAC/soft-delete açığını kapat ve negatif test ekle.
- [x] Yapılandırılabilir Chromium executable desteğiyle 33 farklı işlevsel E2E senaryosunu çalıştır; 390/768/1280px viewport kapsamı geçti (uzak CI sonucu ayrı).
- [x] Lint, TypeScript, Prisma validate, unit, integration ve E2E baseline'ını tek komutta raporlayan `check:local` kontrolünü ve CI bootstrap'ını tanımla (CI çalıştırma kanıtı açık).

### Faz 1 — Dosya güvenliği, işleme ve tutarlılık

- [x] Antivirüs/karantina state machine ve scanner adaptörü; gerçek ClamAV CLEAN/EICAR/erişilemeyen scanner fail-closed kabulü.
- [x] Kalıcı processing worker, retry/lease/dead-letter, offline browser E2E, yerel gerçek API/worker restart ve yönlendirme telafisi.
- [x] Fiziksel blob/byte hesabı ve atomik quota rezervasyonu.
- [x] Kalıcı storage journal, scoped kurtarma, commit makbuzu ve sınırlı observer; gerçek provider PUT rollback ve cross-mount MOVE telafisi geçti. Belirsiz kullanıcı dosyaları otomatik silinmez.
- [x] Eşzamanlı sürüm sıra üretimini düzelt.
- [x] Production DMS dosya sınırını 20 MiB ile koru; multipart öncesi ortak admission, sınırlı FIFO/receive süreleri ve 20 × 20 MiB gerçek API bellek/arıza kanıtı ekle.

### Faz 2 — Yönetilebilir belge kataloğu

- [x] Document type tanımı ve immutable schema version.
- [x] Dinamik metadata alanları, validasyon, snapshot, eski-veri migration testi ve ortak Merkez/Kabul UI.
- [x] Merkezi belge kod şeması, transaction-safe sequence, rezervasyon defteri ve eski-veri migration testi.
- [x] Metadata field diff audit'i.

### Faz 3 — Kurumsal yaşam döngüsü

- [x] Türlü/yönlü belge ilişkileri, iki uçta yetki, döngü/duplicate kontrolü, gizlilik ve immutable kaldırma geçmişi.
- [x] RECEIVED/PUBLISHED semantiği ve yayınlanan sürüm politikası.
- [x] Uygulama içi notification + mevcut outbox, worker teslimatı, okundu/tercihler, yetkili sayaçlar, processing hatası ve süre hatırlatması.
- [x] Yapılandırılabilir retention, legal hold, aday değerlendirmesi ve farklı kişilerin inceleme onayları. Kullanıcı kararıyla bu sürüm fiziksel belge imhası yapmaz.

### Faz 4 — Ölçek ve intake otomasyonu

- [x] Belge Merkezi için SQL tabanlı yetkili arama, istatistikler, gelişmiş filtreler, ilişki/aday okumaları ve cursor pagination (production yük kabulü açık).
- [x] Gmail otomasyonu bu yayın profilinde kapalı; server worker/PubSub ve token rotation etkin Gmail yayınına ait ayrı kapsamdır.
- [x] Kabul/iş listelerinde SQL yetki, FIFO cursor, arama ve API uyumluluğu; yeniden işleme aktif lease/zararlı dosya koruması (yönlendirme outbox dead-letter replay yönetimi ayrı açık iş).
- [x] Belge Merkezi için 100k belge performans ve doğal sorgu planı testi; aynı fixture'da 50k kabul/4.002 iş sayfalaması, 50k belge/4.002 sürüm sınırlı bellekli tam JSON export ve 99.999 bağlantıyla ilişki/aday okuma (eşzamanlı production yükü ve grafik yazım bütçesi açık).

### Faz 5 — Production kanıtı

- [x] Temiz yerel veritabanında 35 migration ve sentetik canlı16-ledger başlangıcından idempotent geçiş; eski core kayıtları ve checksum/policy tanımları korundu. Kullanıcı canlı veri kopyasını reddetti; gerçek veriyle prova yapılmadı ve yapılmayacak.
- [x] Gerçek Nextcloud/ClamAV ayrılmış sentetik servis kabul paketi. Aynı release ile gerçek uygulama staging/PM2/ERP kabulü DMS-P0-06 altında açık kalır.
- [x] Gmail/OpenAI opt-in bu yayın profilinde kullanılmıyor; etkinleştirilirse gerçek servis kabulü gerekir.
- [x] Kullanılmayan OpenAI/Gmail için bağımsız varsayılan-kapalı deployment bayrakları, API/worker servisinde sıfır dış ağ çağrısı ve kapalı UI kanıtı.
- [x] Ayrı ortamda gerçek sağlayıcı imajından restore tatbikatı, 6 Ekim kullanıcı kararıyla kapsam dışı; test başarısı değil, doğrulanmamış geri dönüş için kabul edilmiş operasyon riski.
- [x] Gerçek Nextcloud üzerinde sınırlı observer ve hata sonrası kurtarma kabulü; provider dosyaları ayrılmış test klasörlerinde, domain DB yalnız yeni yerel sentetik verilerle doğrulandı.
- [x] Tanımlı yerel yük/bellek bütçeleri, failure injection, DMS responsive/klavye ve güvenlik senaryoları. Bu sonuç production SLA, sınırsız grafik yazımı veya bütün uygulama erişilebilirlik sertifikası değildir.
- [ ] Açık bulgu/risk kabulü olmadan final production-readiness kararı.

## 11. Regresyon matrisi

DMS çalışması aşağıdaki mevcut özellikleri bozmamalıdır:

- Login, CSRF, session revoke, password reset.
- Sistem yöneticisinin özel içeriğe örtük erişememesi.
- Alan owner-only üye/ayar yönetimi.
- Ortak dosya chunk upload, pause/resume, download, rename, delete.
- Public link ve archive worker.
- Nextcloud Group Folder provisioning/reconcile.
- Append-only audit ve merkezi CSV export.

Her faz sonunda en az `npm test` ve ilgili entegrasyon/E2E dilimi; Faz 0 ve release kapısında tam paket çalıştırılacaktır.

## 12. Audit tamamlama tanımı

Bu audit belgesi tamamlanmış sayılmaz; aktif remediation programının kaynağıdır. Audit'in tamamlanması şu çıktıları gerektirir:

- Bütün P0/P1 maddelerinde kod, migration, test ve gerektiğinde operasyon belgesi.
- Her maddenin kabul ölçütünün otomatik test veya tekrarlanabilir runbook kanıtı.
- Capability map'in son durumda “mevcut ve kullanılabilir” ya da açıkça kabul edilmiş P2 riskine dönmesi.
- Son tam doğrulama raporu ve production-ready / not-ready kararı.

## 13. Başlangıç durumu özeti

| Alan | Durum | Yorum |
|---|---|---|
| Mimari entegrasyon | Sarı | Aynı Document/Nextcloud/audit/policy temeli doğru |
| Yetkilendirme | Sarı | Ana DMS güçlü; intake listesinde bypass var |
| Sürüm/workflow | Sarı-yeşil | Temel ve testler güçlü; concurrency ve lifecycle semantiği eksik |
| Dosya güvenliği | Kırmızı | Antivirüs/karantina yok |
| İşleme dayanıklılığı | Kırmızı | Tarayıcıya bağlı, gerçek worker yok |
| Veri tutarlılığı | Sarı-kırmızı | Telafi var; atomik quota/blob/reconciliation eksik |
| Metadata/katalog | Kırmızı | Dinamik tür/alan ve kod şeması yok |
| Arama/ölçek | Kırmızı | Bellek filtresi, kayıt tavanı, indeks eksik |
| Test kanıtı | Sarı | Unit/build/integration yeşil; E2E browser eksik |
| Operasyon | Sarı | Runbook/health/backup çerçevesi var; DMS worker/metric/DR kanıtı eksik |

İlk uygulama sırası: **bağımlılık güvenliği → intake yetki açığı → E2E baseline → worker/antivirüs/tutarlılık**.

## 14. Nihai yerel teslim ve yayın kararı

6 Ekim 2026 tarihinde yerel geliştirme, erişim düzeltmesi, güncellenmiş sunum ve bütün sistem kullanım kılavuzu teslim edildi. Kullanıcının açık deploy talebiyle `86db259a479684d4c9cb5f98efd959196ef070b0` uygulama kaynağı https://filehub.burayrailway.com/ adresinde yayına alındı. Dış erişim ve gerçek tarayıcı kontrolü 03:18 Europe/Istanbul'da başarılıdır. Sonraki yerel deployment şablonu ve yayın kaydı commit'leri uygulama runtime kaynağını değiştirmez.

| Teslim | Sonuç |
|---|---|
| Yerel uygulama ve testler | Son erişim düzeltmesi dahil 164 unit, 61 entegrasyon ve 36 farklı E2E senaryosu; diğer SSR/CSP/API/worker kapıları ve hedefli ekran kontrolleri başarılı |
| Linux yayın doğrulaması | Yayın SHA'sında lint, TypeScript, 164 unit, native build, iki SSR ve dokuz sentetik PostgreSQL 16 migration/uyumluluk testi geçti |
| Gerçek servis kabulü | Nextcloud 34.0.2 ve ClamAV; ayrılmış sentetik klasörlerde tarama, dosya işlemleri, journal ve kurtarma geçti |
| Yönetim ve departman sunumu | [32 slaytlık güncel PowerPoint](../artifacts/presentations/FileHub-Belge-Yonetimi-IK-ve-Teknik-Ofis-v4.pptx), konuşmacı notları, İK/demiryolu Teknik Ofis senaryoları; istenen kapak alt satırı kaldırıldı |
| Kullanım kılavuzu | [37 sayfalık bütün sistem kılavuzu](../artifacts/documents/FileHub-Tum-Sistem-Kullanim-Kilavuzu.docx), 32 bölüm, doğal dilde adım adım kullanım |
| Canlı veri korunumu | 40 kullanıcı, 9 alan, oturum/rol/kota/ERP eşlemeleri dahil on core tablonun eski değerleri ve özel hesap politikaları kesim sırasında eşleşti; 122 dosyanın metadata/kota envanteri korundu |
| Production servisleri | Yeni arayüz, API ve ayrı worker PM2'de online; kalıcı başlangıç listesi ve yedek listede yalnız üç yeni servis var. HTTPS sağlık, hazır olma ve nonce CSP/hydration geçti |

**Karar:** Kullanıcının yetkilendirdiği teknik yayın tamamlandı; ERP üzerinden gerçek kullanıcının FileHub kısayoluyla giriş teyidi kaldı. Kullanıcı bu kontrolü yayın sonrası yapmayı kabul etti. Canlı veri dump/clone/export alınmadı. Sağlayıcı imajından restore tatbikatı ve son imaj tarih/saat teyidi kullanıcı kararıyla yapılmadı; güncel yedek ve geri yüklenebilirlik doğrulanmış sayılmaz. DMS-P0-01 en geç 20 Ekim 2026 00:00 Europe/Istanbul'a kadar koşullu kabulde kalır; kabul otomatik uzamaz. Fiziksel imha, OpenAI ve Gmail kapalı yayın profilinde kalır. Bu sonuç koşulsuz güvenlik, sıfır hata veya sıfır veri kaybı garantisi değildir.

Güncel sunum SHA-256'sı `534b08a15f76eb019b57269c5c49a77eb9dc211153e3ec69272a23c363eaa681`, kılavuz SHA-256'sı `fc5a0079d541c1319e5402cfc3d909d3a936aa85245aa6131a068c24c872ffca`'dır. Slaytlar ve kılavuz sayfaları render edilerek görsel incelendi; sunum yapılacak bilgisayarda PowerPoint ve konuşmacı notları ayrıca açılmalıdır.
