# Portal API’si ve veri modeli

Express uygulaması iş kurallarını modül bazında yürütür. Kimlik doğrulama, PostgreSQL bağlantı yönetimi ve HTTP hata yanıtları ortaktır. İSG bildiriminin değerlendirme kararı İSG modülüne, bu karardan doğan faaliyetin sorumlusu, kanıtı ve kapanışı kalite modülüne aittir. Kaynak bildirim kimliği iki kaydı birbirine bağlar. [Uygulamanın giriş noktası](src/app.ts) · [İSG yolları](src/modules/safety/routes.ts) · [Kalite yolları](src/modules/quality/routes.ts)

## Planlanan vardiya hizmeti

Vardiyayı yayımlama, konumlu girişi doğrulama, SMS ve anlık bildirim işlerini planlama ve açık vardiyayı kapatma sunucunun sorumluluğu olacak. Arka plan süreci işyerinin kuralını uygulayacak ve kaydın çalışan tarafından mı yoksa sistem tarafından mı kapatıldığını saklayacak. [Vardiya senaryosu ve kabul örnekleri](../../MIMARI.md#vardiya-otomasyonu)

## Bir isteğin erişim kapsamı nasıl belirlenir?

1. **Hesap doğrulanır.** Tarayıcı oturum çerezini gönderir. Sunucu anahtarın özetini ve son geçerlilik zamanını PostgreSQL’de kontrol eder. Kullanıcının aktif kurum üyeliklerinden seçili kuruma ait rol, personel ve departman bilgileri okunur. Tarayıcı seçimini normal isteklerde `X-Organization` başlığında, doğrudan indirme bağlantılarında `org` sorgu parametresinde taşır.
2. **Kurum sınırı veritabanına uygulanır.** İş modülünün yönlendiricisi havuzdan bir bağlantı alır, `buray_portal_scoped` rolüne geçer ve `portal.organization` değerini doğrulanmış kurumla ayarlar. PostgreSQL satır güvenliği (RLS) o bağlantıdaki sorguları kurum kapsamına alır. İşlem bitince rol ve kurum seçimi sıfırlanır. Sıfırlama başarısızsa bağlantı havuzdan çıkarılır. Böylece aynı bağlantının sonraki isteğe önceki firmanın kapsamını taşıması önlenir.
3. **İşlem yetkisi denetlenir.** İSG ve kalite yolları ayrıca URL’deki işyerini doğrular. İşyeri üyesi kendi bildirimlerini ve kendisine atanmış faaliyetleri görebilir. Değerlendirme İSG uzmanı veya kurum yöneticisine, etkinlik doğrulaması kalite sorumlusu veya kurum yöneticisine açıktır. Faaliyetin sorumlusu kendi işini doğrulayamaz.

Kurum sınırı, işyeri erişimi ve işlemi yapma yetkisi farklı sorulara cevap verir. Örneğin aynı firmadaki iki çalışanın birbirinin yerine kapanış yapmasını kurum filtresi tek başına engelleyemez. Yeni bir iş uç noktası eklerken kurum kapsamı için `scopedRouter`, işyerine bağlı süreçlerde de `siteAccess` kullanılır. [Oturum çözümleme](src/shared/auth/service.ts) · [Kapsamlı bağlantı yönetimi](src/shared/scoped-router.ts) · [İşyeri erişimi](src/modules/organization/routes.ts)

## Neden işyeri ve departman ayrı?

Departman, kurum içindeki organizasyon birimidir. İşyeri olayın gerçekleştiği fiziksel yerdir. Bir bakım departmanı iki fabrikaya hizmet verebilir. Bu nedenle departman ağacı, personelin tarihli işyeri görevlendirmesi ve kullanıcının işyeri erişimi ayrı tutulur. Bir çalışanın görevi sona erdiğinde geçmiş olayın işyeri değişmez. Erişimi kaldırmak gerekiyorsa yönetici işyeri üyeliğini ayrıca günceller.

| İlişki | Veritabanının koruduğu kural |
| --- | --- |
| Kurum ↔ hesap | `organization_members` aynı hesabın her kurum için rolünü ve varsa personel kartını taşır. |
| İşyeri ↔ kullanıcı | `workplace_members` işyerini ve kullanıcının üyeliğini aynı kurum üzerinden bağlar. |
| İşyeri ↔ personel | `employee_workplaces` başlangıç ve bitiş tarihlerini saklar. API aynı kişi ve işyerindeki çakışmaları personel satırını kilitleyen bir işlem içinde kontrol eder. |
| Bildirim ↔ faaliyet | Birleşik yabancı anahtar kaynak bildirimin kurum ve işyerini doğrular. Pilot modelinde bir bildirim en fazla bir düzeltici faaliyet başlatabilir. |
| Faaliyet ↔ doküman | İsteğe bağlı bağlantı kurum, doküman kimliği ve sürüm numarasını birlikte taşır. Kapanış anında yetkili kişinin ilgili yayımlanmış sürüme erişebildiği denetlenir. |

İlk geçişte eski kayıtlar Buray Demiryolu kurumuna alınır. Mevcut hesapların rolleri kurum üyeliklerine aktarılır ve Merkez işyerine kullanıcı erişimi verilir. Tarihsel personel görevlendirmeleri kurumun doğruladığı tarihlerle girilir. Kurum kapsamını uygulayan sürüm tüm trafiği devraldıktan sonra ikinci firma açılır. [Kurum migrasyonu](migrations/0002_organization_scope.sql) · [Görevlendirmeler ve doküman sürümü](migrations/0003_workplace_history.sql)

## Yanıt kaybolduğunda neden ikinci bildirim oluşmuyor?

Bir kullanıcı **Gönder** dediğinde tarayıcı bir `operationId` gönderir. Sunucu kaydı yazdıktan sonra bağlantı kesilirse istemci yanıtı alamaz. Aynı isteği başka bir uygulama kopyası karşılayabileceği için tekrar kontrolü PostgreSQL’deki `UNIQUE (organization_id, operation_id)` kısıtına dayanır.

| İstek | Sonuç |
| --- | --- |
| Kurumda ilk kez kullanılan işlem kimliği | `201` ve yeni bildirim kimliği |
| Aynı kurum, işlem kimliği, bildiren, işyeri ve açıklama | `200` ve ilk bildirim kimliği |
| Aynı kurum ve işlem kimliğiyle farklı işyeri, bildiren veya açıklama | `409` çakışma |

Bu davranış ramak kala bildirimi oluşturma işlemine özgüdür. Kalite faaliyeti açarken tekrar, kaynak bildirim üzerindeki benzersizlik kısıtıyla engellenir. İzin çakışmasında personel satırı kilidi, doküman güncellemesinde satır kilidi ve beklenen sürüm numarası kullanılır. [Bildirim oluşturma](src/modules/safety/routes.ts) · [İzin işlemleri](src/modules/hr/service.ts) · [Doküman işlemleri](src/modules/documents/service.ts)

## Mevcut modüllerin iş kuralları

- **İK:** İzin sahibi ve talebi açan kişi aynı talebi onaylayamaz. Ret gerekçesi zorunludur. İK, işe girişte evrak, ekipman, erişim ve oryantasyon görevlerini izler. Puantajda çalışan ve gün başına bir kayıt tutulur. İş merkezlerine dağıtılan dakikaların toplamı günlük süreye eşit olmalıdır.
- **Dokümanlar:** Kurum geneli, departman ve kısıtlı erişim kapsamları dosya indirme, imza ve teslimatta da uygulanır. Sahip, sürümü yükleyen ve onaya gönderen kişi aynı sürümü onaylayamaz. Yeni taslak hazırlanırken okuyucu son yayımlanan sürümü görür. Teslim alındı bilgisi belirli bir sürüm ve alıcı için kaydedilir.
- **Çalışma alanı:** Onay merkezi kullanıcının karar verebileceği izin ve dokümanları tek sorgu sonucunda listeler. Karar verildiğinde kaydı ilgili modül günceller. [Onay merkezi](src/modules/workspace/service.ts)

Dosya içeriği ve sürüm bilgileri PostgreSQL’de aynı işlem içinde kaydedilir. Yazma yarıda kalırsa bir sürümün kendisine ait dosya olmadan yayımlanması önlenir. Bu seçimin işletim maliyeti, her yeni dosya sürümünün veritabanı ve yedek hacmini büyütmesidir. Belge hacmi arttığında saklama kararını toplam dosya boyutu, yedekleme süresi ve ölçülen geri yükleme süresiyle yeniden değerlendirmek gerekir. [Doküman şeması](src/modules/documents/schema.ts)

## Şema değişikliği ve doğrulama

Drizzle migrasyonları sıralı SQL dosyalarıdır. Migrasyon komutu PostgreSQL danışma kilidini alır. İki yayın işlemi aynı anda başlarsa şema güncellemeleri sıraya girer. Kilit, eski uygulamanın yeni şemayla uyumluluğunu sağlamaz. Örneğin eski sürümün okuduğu bir sütunun kaldırılması, o sürüme dönüş süresi sona erdikten sonraki yayına bırakılmalıdır. [Migrasyon çalıştırıcısı](src/shared/db.ts)

Depo kökünde `npm test` çalıştırılır. Testler geçici PostgreSQL ve gerçek HTTP istekleriyle, aynı sicilin iki ayrı firmada kullanılmasını, başka kurumun belgesinin indirilememesini, işyeri erişimi kaldırıldıktan sonraki isteği, aynı bildirimin eşzamanlı gönderimini ve faaliyetin kapanışını sınar. [Entegrasyon testleri](../../tests/workflows.test.ts) · [Kurulum ve sürüm provası](../../README.md)
