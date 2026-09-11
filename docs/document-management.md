# Belge Merkezi — Akıllı Belge Yönetimi

Belge Merkezi, "Buray Belge Merkezi" pilotunun (buray-dms) File Hub mimarisine taşınmış halidir. Pilotta D1/R2 ve ChatGPT Sites kimliği kullanılıyordu; File Hub'da aynı iş kuralları PostgreSQL/Prisma, Fastify, File Hub oturumu ve Nextcloud depolaması üzerinde çalışır. Dosya baytları hiçbir zaman portal veritabanına yazılmaz.

## Kapsam

- Belge kaydı: başlık, numara, tür, proje, firma, tarihler, sınıflandırma, etiketler ve notlar. Belge numarası ortak alan içinde benzersizdir; boş bırakılırsa `BRY-XXXXXXXX` üretilir.
- Sürümleme: her dosya, üstveri değişikliği, geri alma, belge kabul yönlendirmesi ve AI taslağı yeni bir sürüm satırıdır. Üstveri sürümleri dosyayı yeniden yüklemez; önceki sürümün dosyasını ve sayfa metnini devralır. Onaylı sürüm (`releasedVersionId`) yeni taslak yüklendiğinde korunur.
- Metin çıkarımı: dijital PDF metni PDF.js, taranmış sayfalar ve görseller Tesseract.js (Türkçe + İngilizce), DOCX metni Mammoth ile **tarayıcıda** çıkarılır ve `POST /api/dms/documents/:id/processing` ile kalıcılaştırılır. Sunucu OCR işçisi yoktur; sekme kapanırsa iş "Belge işleme" listesinden yeniden çalıştırılır.
- Otomatik belge bilgisi önerisi: yükleme penceresinde dosya seçildiğinde ilk 3 sayfa tarayıcıda okunur ve metin `POST /api/dms/suggestions` ile sunucudaki kural tabanlı çıkarıma (`server/dms/metadata-extraction.ts`) gönderilir. Başlık, tür, numara, proje, firma, belge/geçerlilik tarihi, gizlilik, etiketler ve kısa özet için yalnız boş veya varsayılan alanlar doldurulur; kullanıcının elle girdiği alanlar korunur ve her alanın gerekçesi yanıtta döner. Öneriler kaydedilmez, denetim izine yazılmaz ve doğruluk garantisi taşımaz. İnceleme belgenin tüm sayfalarını okuduysa yükleme sonrası metin çıkarımı tekrarlanmaz. Belge detayındaki "Metinden öner" aynı kuralları kayıtlı sayfa metnine uygular (başlık değiştirilmez).
- Arama: belge üstverisi ve güncel sürüm sayfa metni üzerinde Türkçe duyarlı normalize edilmiş alt dize araması; sonuçlar yalnız erişilebilir alanlarla sınırlıdır ve eşleşen sayfa/özet döner.
- Onay iş akışı: `DRAFT → REVIEW → APPROVED | REJECTED`, `ARCHIVED ↔ DRAFT`. Kararlar sürüme bağlanır ve `DocumentDecision` ile denetim izine yazılır. Saklama kilidi (`hold`) yalnız alan sahibince değiştirilir; bu sürüm kalıcı silme veya süreye bağlı imha yapmaz.
- Kayıt arşivi, iş kuyruğu, belge etkinliği ve JSON envanter dışa aktarma (`GET /api/dms/export`, depolama yolları hariç).
- AI sözleşme incelemesi: OpenAI Responses API, katı JSON şeması, `store:false`; alıntılar kaynak sayfa metniyle birebir/tekil doğrulanır; seçilen değişikliklerden düz Word taslağı üretilir.
- Belge kabul: departman ortak alanları + belge kabul alanı, kural tabanlı sınıflandırma, otomatik/elle yönlendirme, kişisel alanlar ve Gmail ek alımı.

## Mimari eşleme (pilot → File Hub)

| Pilot (buray-dms) | File Hub |
|---|---|
| ChatGPT Sites kimliği (e-posta) | File Hub oturumu (Argon2id, opaque cookie, CSRF) |
| `workspaces` (shared/private/intake) | `SharedSpace.kind` = `SHARED` / `PERSONAL` / `INTAKE`, `department` |
| `members.role` admin/editor/reviewer/viewer | Alan sahibi (owner) / `EDIT` / `APPROVE` / `VIEW` izin bitleri; yeni `REVIEWER` rolü = `VIEW+DOWNLOAD+APPROVE` |
| R2 `documents/<doc>/<version>` | Nextcloud Team Folder içinde `.belge-merkezi/<documentId>/<versionId>_<dosya adı>` |
| D1 tabloları | `Document`, `DocumentVersion`, `DocumentPage`, `DocumentJob`, `DocumentDecision`, `ContractReview`, `RoutingRule`, `IntakeRecord`, `GmailCursor` |
| `audit` tablosu | `ActivityLog` (append-only), `DOCUMENT_*`, `CONTRACT_*`, `INTAKE_*`, `GMAIL_*` eylemleri |
| `revision` + `last_event` ile iyimser eşzamanlılık | `Document.revision` karşılaştırmalı `updateMany` + Prisma transaction; sürüm sıra numarası yoğun (`1, 2, 3…`) |
| WebMCP araçları | Taşınmadı (ChatGPT Sites'a özgü) |

## Yetki kuralları

Belge erişimi her istekte `belge → ortak alan → üyelik` zinciriyle çözülür. Erişimi olmayan kullanıcıya belgenin varlığı `404` ile gizlenir. Kapalı ortak alanlarda yalnız görüntüleme yapılır (alan sahibi için); değiştirici işlemler `409 SPACE_CLOSED` döner.

| İşlem | Gerekli izin |
|---|---|
| Belge listesi, detay, sayfa metni, öneri, etkinlik | `VIEW` |
| Dosya indirme / önizleme | `DOWNLOAD` |
| Yeni belge yükleme, belge kabul dosyası, Gmail eki | `UPLOAD` |
| Yeni sürüm, üstveri, geri alma, metin işleme, onaya gönderme, arşiv/geri yükleme, sözleşme incelemesi ve taslak | `EDIT` |
| Onay / düzeltme kararı | `APPROVE` (`REVIEWER`, `MANAGER`, alan sahibi) |
| Saklama kilidi, yönlendirme kuralları, Gmail alımı | Alan sahibi |
| Departman kurulumu | Oturum açmış kullanıcı (alanların sahibi olur; alan limiti ve kota uygulanır) |

Kişisel alanlara (`PERSONAL`) üye eklenemez. Şirket içi (`COMPANY_PUBLIC`) alanlardaki belgeler tüm aktif kullanıcılara görüntülenir/indirilir.

## Depolama ve dosya koruması

- Belge dosyaları ortak alanın Nextcloud Team Folder'ındaki `.belge-merkezi` sistem klasöründe tutulur; alan kotasına, arşiv paketine ve alan yaşam döngüsüne (kapatma) dahildir.
- Dosya gezgini `.belge-merkezi` klasörünü listelemez; listeleme, indirme, klasör oluşturma, yeniden adlandırma, silme, upload oturumu ve public-link rotaları bu yolu `403 DOCUMENT_FOLDER_RESERVED` ile reddeder.
- Yükleme sırası: dosya doğrulanır (uzantı, imza, DOCX yapısı, boyut) → Nextcloud'a yazılır → belge/sürüm/iş/denetim kayıtları tek transaction ile oluşturulur. Transaction başarısız olursa dosya geri alınır.
- `uploadId` (UUID) verilirse aynı kimlik ve aynı içerikle tekrar yükleme yeni kayıt açmaz (`replayed: true`).
- Belge kabul yönlendirmesi belgenin klasörünü hedef alanın Team Folder'ına WebDAV `MOVE` ile taşır; kota kullanımı kaynak alandan düşülüp hedefe eklenir. Veritabanı adımı başarısız olursa klasör geri taşınır.

## Sınırlar

| Sınır | Değer |
|---|---|
| Tek belge dosyası | `DMS_MAX_DOCUMENT_BYTES` (varsayılan 20 MB) |
| Tek işlemde sayfa | 1.000 sayfa, sayfa başına 100.000 karakter, toplam 3.000.000 karakter |
| Liste/arama | Erişime göre süzülmüş en fazla 2.000 güncel belge, sayfa başına 30 |
| Sözleşme incelemesi | 160.000 kaynak karakteri, 50 bulgu, 180 s sağlayıcı zaman sınırı, kullanıcı başına tek aktif inceleme (5 dk kilit) |
| Gmail alımı | Çağrı başına 5 ileti, 20 ek, 40 MB; ek başına 20 MB |

Arama, `DocumentPage.searchText` üzerinde alt dize eşleşmesi yapar; 1.000 sayfalık pilot için yeterlidir. Büyümede `pg_trgm` GIN indeksi veya ayrı tam metin indeksi eklenmelidir.

## API

Tüm uçlar `/api/dms` altındadır, oturum ve (değiştirici isteklerde) CSRF tokenı gerektirir.

| Uç | Açıklama |
|---|---|
| `GET /settings` | Tür listesi, dosya sınırı, kabul edilen uzantılar, sözleşme/Gmail yapılandırma durumu |
| `GET /documents?space&status&type&q&page` · `POST /documents` (multipart: `spaceId`, `metadata`, `file`, `uploadId?`) | Liste/arama ve yeni belge |
| `GET /stats` · `GET /jobs` · `GET /export` | İstatistik, bekleyen işler, JSON envanter |
| `GET /documents/:id` · `/pages?version` · `/file?version&disposition` · `/suggestions` · `/activity` | Detay, sayfa metni, dosya, kayıtlı metinden belge bilgisi önerisi, belge etkinliği |
| `POST /suggestions` | `{ filename, pages[] }` (en fazla 10 sayfa) → alan önerileri ve gerekçeleri; içerik saklanmaz |
| `POST /documents/:id/processing` | `{ versionId, pages[], processor }` veya `{ versionId, error }` |
| `POST /documents/:id/versions` (multipart `file`, `revision`) · `/metadata` · `/rollback` | Yeni sürüm türleri |
| `POST /documents/:id/submit` · `/decision` · `/archive` · `/restore` · `/hold` | İş akışı (`revision` zorunlu) |
| `GET/POST /documents/:id/contract-reviews` · `POST /documents/:id/contract-draft` | AI sözleşme incelemesi ve Word taslağı |
| `POST /departments` · `GET /intake/:id` · `POST /intake/:id/rules` · `/route` · `/gmail` | Belge kabul |

Hata yanıtları File Hub standardındadır (`{ error: { code, message, fields?, requestId } }`). İyimser eşzamanlılık çakışmaları `409 DOCUMENT_CHANGED`, belge numarası çakışması `409 DOCUMENT_NUMBER_EXISTS` döner.

## Tarayıcı işleme motorları

`npm run processors:prepare`, `pdfjs-dist` worker'ını, `tesseract.js` worker/çekirdeğini ve `tur`/`eng` dil verilerini `public/processors` altına kopyalar (dil verileri yalnız eksikse jsDelivr'den indirilir). Klasör Git'e eklenmez. Geliştirme ve `vinext start` CSP'si `worker-src 'self' blob:` ve WebAssembly için `script-src 'unsafe-eval'` içerir; Nginx önünde UI için ayrı bir CSP tanımlanacaksa aynı yönergeler korunmalıdır.

## Sözleşme incelemesi

Belge detayı → "AI sözleşme incelemesi". Şirketin sözleşmedeki tam adı, rolü, uygulanacak hukuk varsayımı ve ticari öncelikler girilir. Sunucuda `OPENAI_API_KEY` tanımlıysa kullanılır; değilse kullanıcı tek istek için anahtar girer. Anahtar loglarda ve denetim izinde redakte edilir, veritabanına yazılmaz. Rapor incelenen sürüme ve kaynak metin özetine bağlıdır; sürüm değişince taslağa uygulanamaz. Model varsayılanı `OPENAI_CONTRACT_MODEL=gpt-5.4`. Bu bir ön incelemedir; güncel mevzuat araması yapmaz ve hukukçu kontrolü gerektirir. Üretilen Word taslağı çıkarılan metinden oluşur; biçim, tablolar, görseller ve imzalar korunmaz.

## Belge kabul, departmanlar ve Gmail

- `POST /api/dms/departments` departman başına bir `SHARED` alan (department alanı dolu), bir `INTAKE` alan ve varsayılan kuralları (sözleşme→Hukuk, fatura→Finans, personel→İnsan Kaynakları, satın alma→Satın Alma, çizim→Teknik, sertifika/prosedür→Kalite) idempotent kurar. Her alan, çağıran kullanıcının kotasından ve `maxSharedSpacesPerUser` limitinden düşer.
- Departman ortak alanına eklenen çalışan için `ensurePersonalSpace` en iyi çaba ile kişisel alan açar (2 GiB veya kalan kota; alan limiti/kota yetersizse `PERSONAL_SPACE_SKIPPED` denetim kaydı yazılır ve üyelik ekleme başarısız olmaz). Pilottan farklı olarak departman kurulumu, kuran kişi için otomatik kişisel alan açmaz.
- Otomatik yönlendirme yalnız `automatic` kural, kural puanı ≥ 85, gizli olmayan ve personel belgesi olmayan belge, tüm sayfalar okunmuş (OCR güveni ≥ 80) ve hedefe `UPLOAD` yetkisi varsa çalışır; kişisel alanlara veya kabul alanlarına otomatik yönlendirme yapılmaz. Elle yönlendirmede hedefe yazma yetkisi ve tür seçimi zorunludur.
- Gmail: `.env` içinde `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GMAIL_LABEL_ID`, `GMAIL_MAILBOX` ve `GMAIL_INTAKE_SPACE_ID` (belge kabul alanının UUID'si) tanımlanır. Alım, belge kabul ekranındaki düğmeyle veya ekran açıkken dakikalık kontrolle yapılır; ileti/ek kimliğinden türetilen belge kimliği tekrar alımı önler. Doğrulanamayan ekler atlanır ve raporlanır. Sürekli arka plan alımı ve Pub/Sub yoktur.

## Yapılandırma

| Değişken | Açıklama |
|---|---|
| `DMS_MAX_DOCUMENT_BYTES` | Tek belge dosyası sınırı (1 MB – 200 MB, varsayılan 20 MB). Nginx `client_max_body_size` bu değerden büyük olmalıdır. |
| `OPENAI_API_KEY`, `OPENAI_CONTRACT_MODEL` | Sözleşme incelemesi |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`, `GMAIL_LABEL_ID`, `GMAIL_MAILBOX`, `GMAIL_INTAKE_SPACE_ID` | Gmail belge kabul |

## Kurulum

1. `npm install` ve `npm run processors:prepare`.
2. `npm run db:deploy` — `20260909120000_document_management` migration'ı yeni tabloları, `SharedSpace.kind/department` alanlarını, `REVIEWER` rolünü ekler ve mevcut `MANAGER` üyelerine `APPROVE` bitini verir.
3. `.env` içinde isteğe bağlı OpenAI/Gmail değerlerini tanımlayın.
4. Nginx `client_max_body_size` değerini 32m yapın (bkz. [Nginx](nginx.md)).

## Doğrulama

- Birim testleri (`npm test`): üstveri doğrulama, durum geçişleri, Türkçe normalizasyon, sınıflandırma kuralları, belge bilgisi önerisi kuralları (başlık, tür, numara, tarihler, firma, proje, gizlilik, etiket, özet), dosya imzası/DOCX denetimi, sistem klasörü koruması, depolama adaptörü, sözleşme alıntı doğrulama/uygulama, OpenAI istek sözleşmesi ve hata modları, Word taslağı, Gmail adaptörü.
- Entegrasyon (`npm run test:integration`, gerçek PostgreSQL + Nextcloud): `tests/integration/document-lifecycle.test.ts` yükleme, idempotent yükleme, imza reddi, numara çakışması, Nextcloud'dan bayt doğrulama, sistem klasörü gizleme/koruma, erişim gizleme, 120 sayfa işleme ve idempotent tekrar, içerik/Türkçe arama, onay iş akışı ve rol ayrımı, üstveri sürümü, yeni dosya sürümü, hata/kurtarma, arşiv/geri yükleme, envanter ve denetim izi.
- Uçtan uca (`npm run test:local` veya `npm run test:e2e`, Playwright + Chromium, gerçek tarayıcıda): giriş/yetki, zorunlu parola değişimi, ortak alan ve dosya işlemleri (klasör, chunk yükleme, indirme, yeniden adlandırma, silme, yetkisiz erişim), belge yükleme, dosya seçiminde içerikten otomatik belge bilgisi önerisi ve tarayıcıda metin çıkarımı, içerik araması, doğrulama hataları (imza uyuşmazlığı, numara çakışması), üstveri sürümü, onaya gönderme, onaylayan rolünün onay verip düzenleyememesi, yeni dosya sürümü, arşiv/geri yükleme, envanter, dijital PDF önizleme ve Türkçe OCR, departman kurulumu, otomatik ve elle yönlendirme, yönetim ekranları. Her E2E testi sayfada konsol hatası veya işlenmemiş istisna olmadığını da doğrular.
- Yerel doğrulama yığını (gömülü PostgreSQL + Nextcloud test çifti) [geliştirme belgesinde](development.md) anlatılır.
- Gerçek OpenAI ve Gmail hesaplarıyla test yapılmadı; adaptörler sentetik yanıtlarla doğrulandı.

## Pilottan farklar ve bilinen sınırlar

- WebMCP araçları taşınmadı.
- OCR yalnız tarayıcıda çalışır; sunucu kuyruğu/işçisi yoktur.
- Belge kabul yönlendirmesi dosyaları fiziksel olarak hedef alanın Nextcloud klasörüne taşır (pilotta R2 anahtarı paylaşılıyordu).
- Kişisel alanlar üyelik eklenince en iyi çaba ile açılır; kota veya alan limiti yetersizse atlanır.
- Belge numarası ve arama alt dize tabanlıdır; anlamsal arama yoktur.
- Kalıcı silme, süreye bağlı imha ve antivirüs taraması yoktur; saklama kilidi kayıt amaçlıdır.
