# Birleşik sürüm kabulü

**11 Aralık 2026.** Kaynak revizyonları, veri sınırları ve yerel kurulum [birleşim rehberinde](BIRLESIM.md) yer alır. Bu rapor boş bir yerel profil ve ayrı test veritabanları üzerinde yapılan ölçümleri içerir. [Ekran sonuçları ve kayıt sayıları](kabul-2026-12-11.json) makine tarafından da okunabilir.

## Kullanıcının görebildiği ekranlar

| Kontrol | Sonuç | Kapsam |
|---|---:|---|
| Meditech portalı | 28 geçti | Örnek giriş, ana sayfa, İK, onaylar, puantaj ve tevzi, tüm belge ekranları, işyeri, İSG, düzeltici faaliyet ve kayıt ayrıntıları |
| İki uygulama arasında tek oturum | 5 geçti | Dört FileHub hedefine geçiş, tek kullanımlık bilet ve doğru kurumla yeniden doğrulama |
| FileHub ekranları | 15 geçti | Dosyalar ve belge kabulü, DÖF, etkinlik, arşiv, hesaplar, roller, sistem, ayarlar, inceleme/onay kuyrukları, şablon ve gerçek dosya indirme |
| Kalite kayıtları | 4 geçti | İç denetim planı, şikâyet, cihaz ve kalibrasyon, tedarikçi değerlendirmesi |
| Ortak alan sekmeleri | 6 geçti | Dosyalar, belgeler, üyeler, etkinlik, paylaşımlar, alan ayarları |
| Yönetici dışındaki roller | 3 geçti | İK, editör ve çalışanın FileHub hesabıyla doğru eşleşmesi, yönetim menüsünün yetkisiz hesaba kapalı kalması |
| Çalışan uygulaması | 1 geçti | Dar ekranda aynı Expo uygulamasında parola ile giriş, kendi bildirimini açma ve yeni bildirim formuna erişme |
| **Toplam** | **62 geçti** | Tarayıcının yakalayamadığı JavaScript istisnası ve başarısız kabul adımı yok. |

Örnek profil 24 çalışan, 6 birim, 2 işyeri, 8 Meditech belgesi, 14 gün için 336 puantaj satırı ve 416 tevzi satırı içeriyordu. FileHub tarafında 25 hesap, 21 alan, 7 belge, 1 şablon, 1 numaralı basılı kopya, 1 saklama politikası, 1 denetim ve bağlı bulgu/DÖF, 1 şikâyet, 1 cihaz ve kalibrasyon, 1 tedarikçi değerlendirmesi, 1 süreli vekâlet ve 1 dosya arşivi vardı. Kayıt sayıları örnek verinin üretildiği güne aittir. Aynı gün yeniden başlatmada 35 iş tablosunun sayımları birebir aynı kaldı. Oturumlar ve işlem günlükleri bu karşılaştırmaya dahil edilmedi.

## Bağımsız regresyon sonuçları

| Denetim | Ölçülen sonuç |
|---|---|
| Portal üretim derlemesi ve izole PostgreSQL iş akışları | Derleme ve 17 test geçti. Kurum sınırı, oturum, imza, teslim, mobil bildirim ve bağımsız kapanış dahil. |
| FileHub kaynak ve derleme | TypeScript, ESLint, Node SSR üretim derlemesi ve 2 oluşturulan HTML testi geçti. |
| FileHub birim testleri | Linux’ta 191 testin tamamı geçti. Windows’ta 184 geçti. Unix süreç ve soketlerine özgü 7 test Linux turunda çalıştı. |
| FileHub entegrasyonu ve süreç yönetimi | Windows tam grubunda 75 test geçti. Windows’ta atlanan gerçek süreç kesintisi ve veri kurtarma testi Linux’ta geçti. Yeni kimlik eşleme testi ve Linux’ta durdurma, başlatma ve kalıcılık testi de geçti. |
| FileHub tarayıcı regresyonu | 8 boş test ortamındaki genel turda 51 senaryo geçti. Ayrı servis profili isteyen 5 senaryo kendi profilinde geçti. İşçi/bildirim turunda 3, ERP/şablon/işçi turunda 7 geçiş vardır. Tekrarlanan senaryolar toplama ikinci kez eklenmez. |
| Üretim profili | SSR açılışı ve içerik güvenliği için 2 test, API/işçi çalışma sınırında 5 test geçti. Portal Docker imajı yerelde üretildi. İzole Compose ortamında migration 0 ile bitti, sağlık kontrolü başarılıydı ve demo girişi HTTP 401 döndü. Test ortamı kapatıldı. |
| Mobil | TypeScript kontrolü geçildi. Web çıktısı ile Android ve iOS paket içerikleri üretildi. Çalışan ekranları Chromium ile test edildi. |
| Bağımlılıklar | Portal, FileHub ve mobil kilit dosyalarının tam npm taramasında bildirilen düşük, orta, yüksek veya kritik açık yoktu. |
| Arama ve dışa aktarım | 100 bin kayıt içinde 50 bin yetkili belge ve 4 bin güvenilir içerik eşleşmesi doğrulandı. İzole ölçümde 50 bin belgeli PDF, taze erişim kontrolü dahil 9,862 saniye sürdü ve 5.300.817 bayt üretti. Bu donanım ve veri kümesine ait ölçümdür. |

## Linux kontrollerini tekrarlama

Depo kökünde aşağıdaki komutlar yalnız test imajını ve onun geçici dosyalarını kullanır. İlk derleme paket indirmek için ağ erişimi ister. Test konteynerinin dış ağ erişimi kapalıdır.

```sh
docker build -f filehub/Dockerfile.validation -t buray-filehub-qa:local filehub
docker run --rm --init --network none buray-filehub-qa:local node --import tsx --test tests/unit/dms-malware.test.ts tests/unit/document-manifest-file.test.ts tests/unit/local-processes.test.ts
docker run --rm --init --network none buray-filehub-qa:local node scripts/run-local-tests.mjs --skip-e2e tests/integration/document-process-restart.test.ts
docker run --rm --init --network none buray-filehub-qa:local node --test tests/operations/local-stack-lifecycle.test.mjs
```

## Yayına geçmeden önce

Üretim parolaları veya kurumsal dosyalar kullanılmadı. Ürün sahibinin gerçek Nextcloud, antivirüs, HTTPS ters vekil, yedek/geri yükleme, değişmez imza politikası, yetkili hesapların denetim istisnaları ve fiziksel mobil cihazlar için kendi ortamında kabul vermesi gerekir. Expo web önizlemesi ve mobil paket içerikleri, mağaza imzalı APK/IPA ya da cihazda kurulum kanıtı değildir. Bu çalışma canlıya dağıtım ve GitHub’a gönderim yapmadı.
