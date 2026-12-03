# Buray Kurumsal Portal

Türkçe insan kaynakları ve doküman yönetimi uygulaması. React ve Express aynı adresi kullanır. PostgreSQL, personel kayıtlarının, kararların, oturumların ve yüklenen dosya sürümlerinin kalıcı kaynağıdır.

## FileHub Kalite Merkezi

Bu dalda Buray Kurumsal Portal depo kökünde, FileHub ise `filehub/` dizininde bulunur. FileHub komutlarını bu dizinde çalıştırın. [FileHub kurulumu](filehub/README.md)

Kalite Merkezi, yayımlanmış belge sürümlerinin dağıtımını ve kişi bazında okuma teyidini izler. İç denetim bulgusundan DÖF açabilir, kaynağına dönebilir ve kapanış durumunu bulgu ekranından izleyebilirsiniz. DÖF kaydı kök nedeni, aksiyonları, kanıtları ve bağımsız etkinlik değerlendirmesini içerir. [Kalite Merkezi kullanım kılavuzu](filehub/docs/document-management.md#kalite-merkezi)

Yıllık iç denetim planında kapsam, tarih ve denetçi belirlenir. Her denetim, yayımlanmış soru listesinin seçilen sürümünü saklar. Bir sorudan açılan bulguda sorumlu, hedef tarih, kanıt fotoğrafları ve bağlantılı DÖF izlenebilir.

Müşteri şikâyetleri firma ve proje veya ürün referansıyla kaydedilir. Kalite Merkezi’nde geciken müşteri yanıtlarını, çözüm ekibini ve kanıt geçmişini izleyebilir, şikâyeti doğrudan çözebilir veya DÖF’e aktarabilirsiniz.

- [Önce ve sonra karşılaştırması (PDF)](filehub/artifacts/documents/FileHub-Kalite-Merkezi-Oncesi-Sonrasi.pdf) ve [etkileşimli sürümü (HTML)](filehub/artifacts/documents/FileHub-Kalite-Merkezi-Oncesi-Sonrasi.html)
- [İSG örnek talimatı (PDF)](filehub/artifacts/documents/ISG-Katilim-Kontrol-Talimati.pdf)
- [QDMS karşılaştırması, İSG kayıtlarının durumu ve geliştirme sırası](filehub/docs/reports/2026-12-02-filehub-qdms-denetimi.md) · [Denetim kanıtları (JSON)](filehub/docs/reports/2026-12-02-filehub-qdms-kanit.json)

## Yerel kullanım

Node.js 22.13 veya üstü ve npm gerekir. Proje dizininde çalıştırın.

```powershell
npm.cmd ci
npm.cmd run local
```

[Portalı açın](http://127.0.0.1:4310). Giriş ekranında **Örnek çalışma alanı** altında rolü seçip **Örnek alana gir** düğmesine basın. Windows PowerShell dışında aynı komutlarda `npm` kullanabilirsiniz.

İlk açılışta yerel PostgreSQL 17 başlar, migrasyon uygulanır ve 24 kurgusal personel, 6 birim, 8 doküman ile örnek talepler oluşturulur. Sonraki açılışlarda mevcut kayıtlar kullanılır. Windows veri dizini `%LOCALAPPDATA%\BurayPortal\demo` yolundadır. `PORTAL_DATA_DIR`, `PORT` ve `PORTAL_PG_PORT` ile dizin ve portlar değiştirilebilir. Varsayılan HTTP portu 4310, PostgreSQL portu 55438’dir.

| Komut | İşlev |
| --- | --- |
| `npm run dev` | Aynı yerel verilerle Vite geliştirme sunucusunu açar |
| `npm run local` | Üretim derlemesini oluşturur ve yerel örnek alanı açar |
| `npm run local:stop` | Çalışan yerel örnek portalı ve ona ait PostgreSQL sürecini kapatır |
| `npm run typecheck` | API, arayüz, sözleşmeler ve testlerde strict TypeScript kontrolünü çalıştırır |
| `npm test` | Ayrı, geçici bir PostgreSQL kümesinde HTTP iş akışı testlerini çalıştırır |

## İş akışları ve roller

**İnsan Kaynakları** menüsünde Kara Liste, Çalışan Görevlendirme, Çalışan Ara, SGK Sorgula ve Puantaj ve Tevzi bulunur. İzin talepleri, işe giriş ve organizasyon aynı menüden açılır. **Doküman Yönetimi** menüsünde Genel Dokümanlar, Çevrimiçi Belge Arşivi, Dijital Belge Arşivi, E-imzalı Belgeler, Dijital İmza ve Teslim Edilen Belgeler bulunur. Girişte seçilen rol, görünen seçenekleri ve API yetkilerini belirler.

| Alan | Kullanım |
| --- | --- |
| Personel ve organizasyon | Personel kartında sicil, unvan, kurumsal e-posta, departman, başlangıç tarihi ve çalışma durumu bulunur. İK sorumlusu ve yönetici kartları ve birim ağacını düzenler. Pasife alınan personelin bağlı hesabının erişimi durur. |
| Kara Liste ve SGK Sorgula | İK ve yönetici gerekçesiyle kara liste kaydı açar ve kapatma gerekçesini geçmişte saklar. SGK ekranında İK tarafından girilen kontrol tarihi, bildirilen durum ve kaynak belge referansı aranır. Canlı SGK bağlantısı bulunmaz. |
| Görevlendirme | İK görev yeri, sorumluluk ve tarih aralığını kaydeder ve görevi tamamlar. Çalışan kendi görevlendirmelerine erişir. |
| Puantaj ve Tevzi | Her çalışan ve gün için tek puantaj tutulur. İK çalışma süresini iş merkezlerine dağıtabilir. Dağıtılan sürelerin toplamı günlük süreye eşit olmalıdır. Tevzi görünümünde seçilen ayın iş merkezi toplamları ve dağıtılmamış süreler gösterilir. Çalışan kendi puantajını ve dağılımını görür. |
| İzinler | Çalışan kendi talebini açar ve bekleyen talebini geri çekebilir. İK sorumlusu ve yönetici çalışan adına kayıt açabilir. Aynı kişinin bekleyen veya onaylanmış izinleri çakışamaz. Talebi açan ve izin sahibi kendi talebini onaylayamaz. Ret gerekçesi zorunludur. |
| İşe giriş | İK bir personel ve hedef tarih seçer. Evrak, ekipman, sistem erişimi ve oryantasyon görevlerini tamamlar. Çalışan kendi ilerlemesini görür. |
| Dokümanlar | Yönetici ve doküman sorumlusu kategori, başlık, açıklama, sürüm notu ve dosyayla kayıt açar. Her sürüm en fazla 5 MiB dosya içerir. Kapsam kurum geneli, tek departman veya kısıtlı erişim olarak seçilir. Kısıtlı kayda sahibi ve yöneticiler erişebilir. |
| Sürüm ve yayın | Doküman sahibi veya yönetici taslağı onaya gönderir. Kapsama erişimi olan bağımsız bir doküman sorumlusu veya yönetici yayımlar ya da gerekçeyle reddeder. Doküman sahibi, sürümü yükleyen ve onaya gönderen kişi aynı sürüme onay veremez. Yeni çalışma sürümü hazırlandığında okuyucuya önceki onaylı sürüm sunulur. |
| Arşivler | Çevrimiçi arşivde kategori ve erişim kapsamı verilen belge bağlantıları tutulur. Dijital arşivde portalda arşivlenen dosyalar ve sürüm geçmişi yer alır. Sahibi veya yönetici dokümanı aynı erişim kapsamıyla geri alabilir. |
| Dijital İmza ve E-imzalı Belgeler | Yetkili kullanıcı yayımlanmış sürümü RSA anahtarı içeren PKCS#12 dosyasıyla tarayıcısında imzalayabilir veya tek imzacılı ayrık CMS (.p7s) yükleyebilir. Sunucu imza ile sürümün dosya içeriğinin eşleşmesini doğrular ve sertifika parmak izini kaydeder. Sertifika zinciri, iptal durumu ve nitelikli imza statüsü değerlendirilmez. |
| Teslim Edilen Belgeler | Doküman sorumlusu veya yönetici bir yayımlanmış sürümü erişimi olan kullanıcıya teslim eder. Alıcı teslimi onayladığında tarih kaydedilir. Belgenin erişim kapsamı teslimat ve imza kayıtlarına da uygulanır. |
| Onay merkezi | Oturumdaki kullanıcının karar verebileceği izin ve doküman kayıtlarını tek kuyrukta gösterir. Karar, ilgili kayıt üzerinde uygulanır. |

Örnek alanda tek tıklamayla rol seçimi yalnızca geri döngü adresinde etkinleşir. Gerçek hesaplarla çalışan kurulumda oturum, parola ve veritabanında özeti tutulan sekiz saatlik oturum anahtarıyla açılır.

## Mimari

- `apps/web/src/modules` içinde İK, dokümanlar ve çalışma alanı kendi sayfalarını ve rotalarını taşır. Veri okuma TanStack Query, formlar React Hook Form ve Zod, arayüz Tailwind CSS, Radix UI ve Lucide React kullanır.
- `apps/api/src/modules` altında her alanın Drizzle şemaları, iş kuralları ve Express rotaları yer alır. `shared` altında oturum, veritabanı bağlantısı ve HTTP hata işleme bulunur.
- `packages/contracts/src` her iki katmanın kullandığı istek, yanıt, sorgu ve yetki sözleşmelerini tanımlar.
- `apps/api/migrations` SQL migrasyonlarını ve Drizzle şema geçmişini içerir. İkinci migrasyon puantaj, tevzi, görevlendirme, kara liste, SGK kontrolü, çevrimiçi arşiv, imza ve teslimat tablolarını ekler.
- Birim ağacındaki döngüler veritabanı işlemi içinde kontrol edilir. İzin çakışması personel satırı kilitlenerek denetlenir. Doküman işlemleri hem satır kilidini hem de istemcinin gördüğü sürüm numarasını kullanır. Dosya ve üst bilgiler aynı işlem içinde yazılır.

## Harici PostgreSQL ile çalıştırma

Proje kökünde `.env.example` dosyasını `.env` olarak kopyalayın. `DATABASE_URL` değerini uygulama için ayrılmış PostgreSQL veritabanına, `PUBLIC_ORIGIN` değerini kullanıcıların eriştiği adrese ayarlayın. Üretim ayarında HTTPS sonlandıran bir ters vekil sunucunun uygulamaya yönlendirme yapması gerekir. Derlenmiş sunucu varsayılan olarak geri döngü adresinde dinler.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd run db:migrate
```

İlk yöneticiyi PowerShell’de aşağıdaki komutlarla oluşturabilirsiniz. Kullanıcı oluşturma komutu yeni bir hesap ekler ve en az 12 karakterli parola ister.

```powershell
$env:PORTAL_EMAIL = Read-Host 'Yönetici e-postası'
$env:PORTAL_NAME = Read-Host 'Ad soyad'
$env:PORTAL_ROLE = 'admin'
$portalPassword = Read-Host 'Parola' -AsSecureString
$env:PORTAL_PASSWORD = [System.Net.NetworkCredential]::new('', $portalPassword).Password
try { npm.cmd run user:create } finally { Remove-Item Env:PORTAL_PASSWORD }
npm.cmd start
```

Diğer hesaplarda `PORTAL_ROLE` alanı `admin`, `hr`, `editor` veya `member` değerini alır. Hesabı bir personel kartına bağlamak için oluşturma anında `PORTAL_EMPLOYEE_ID` verin. Çalışan adına izin ve departmana bağlı doküman erişimi bu ilişkiyi kullanır. Doküman onayında ikinci bir yetkili hesap gerekir.

## Doğrulama

Entegrasyon testleri gerçek PostgreSQL ve HTTP kullanır. Testler oturum ve rol sınırlarını, pasif personelin erişimini, Türkçe aramayı, sayfalamayı, birim döngülerini, işe giriş görevlerini, eşzamanlı izin ve sürüm isteklerini, inceleme kararlarını, dosya boyutu sınırını ve indirilen içeriğin bire bir eşitliğini kontrol eder. Test veritabanı yerel örnek alandan bağımsızdır.

Alt menü testleri puantaj çakışmasını ve aylık dağıtımı, kara liste kapatma geçmişini, SGK kayıt aramasını, görevlendirme yetkilerini, arşiv erişimini ve geri almayı kapsar. Geçici bir test sertifikasıyla dosya imzalanır. İmzanın farklı içerik için reddedilmesi, sürüme bağlı teslim ve alıcı onayı ayrıca kontrol edilir.
