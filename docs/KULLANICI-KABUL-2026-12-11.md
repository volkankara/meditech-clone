# Birleşim dalının gerçek kullanıcı kabulü

11 Aralık 2026 tarihinde `codex/filehub-meditech-birlesim` dalında, giriş ekranının tema güncellemesinden sonra **110 kullanıcı senaryosu** çalıştırıldı. **58 olumlu ve 52 olumsuz senaryonun tamamı geçti.** Tarayıcıda yakalanmamış hata görülmedi.

[Senaryo kimlikleri, adları, süreleri ve sonuçları](kullanici-kabulu/2026-12-11/sonuclar.json) · [62 ekran ve entegrasyon kontrolü](kullanici-kabulu/2026-12-11/ekranlar.json) · [FileHub regresyon listesi](kullanici-kabulu/2026-12-11/filehub-regresyon.json)

## Gerçek ekranda sınanan işlemler

| Alan | Olumlu | Olumsuz | Örnek doğrulama |
|---|---:|---:|---|
| Giriş, çıkış ve erişim yetkileri | 7 | 8 | Dört rol parolayla giriş yaptı. Telefonda seçilen örnek rol doğru hesabı açtı. Geçersiz e-postada odak hatalı alana döndü. Çıkış yapan veya yetkisiz çalışan korunan kayda ulaşamadı. |
| Personel ve İK | 11 | 11 | Personel kartı, izin, işe giriş listesi, organizasyon, görevlendirme, puantaj, tevzi, kara liste ve SGK kaydı işlendi. Yinelenen sicil, ters tarih ve eksik tevzi reddedildi. |
| Dokümanlar, dijital imza ve teslim | 8 | 9 | İndirilen dosyanın tüm baytları karşılaştırıldı. Yazarı kendi sürümünü onaylayamadı, gönderen alıcının yerine teslimi onaylayamadı. Geçici sertifika ile imza, arşivleme ve geri alma geçti. |
| İşyeri, mobil bildirim, İSG ve düzeltici faaliyet | 8 | 10 | Çevrimdışı gönderim metni korundu. Bağlantı dönünce tek kayıt oluştu. Sorumlu kanıtı girdi, ayrı bir yönetici doğruladı ve çalışan mobilde kapanışı gördü. |
| FileHub belgeleri, ortak alan ve kalite | 12 | 10 | Yükleme, içerik araması, yeniden adlandırma, çöp kutusu, kabul yönlendirmesi, DÖF, denetim listesi, şikâyet, kalibrasyon cihazı ve tedarikçi kaydı sınandı. |
| Ana sayfa ve onay merkezi | 6 | 2 | Kişisel karta erişim, aktif çalışan filtresi, boş arama, çakışan izin, gerekçeli ret ve talebin geri çekilmesi doğrulandı. |
| FileHub yönetimi ve şablonlar | 6 | 2 | Test hesabı oluşturuldu ve devre dışı bırakıldı. Sistem durumu, ortak alanın altı sekmesi, şablon önizlemesi ve şablondan taslak üretimi denendi. |

Playwright, uygulamaların çalışan web arayüzlerinde oturum açtı, tıkladı, alanları doldurdu, dosya yükledi ve dosya indirdi. Bu 110 senaryo için API ile kayıt oluşturulmadı, oturum çerezi enjekte edilmedi ve sunucu yanıtı taklit edilmedi. Mobil çevrimdışı testi sırasında tarayıcının bağlantısı kesilip geri açıldı. Yalnızca bu teste açılan profildeki kurgu hesaplar ve yerel servisler kullanıldı.

### Giriş ekranı

[Masaüstü görünümünde](kullanici-kabulu/2026-12-11/giris-masaustu.png) portal modülleri ve oturum formu yan yana, [telefon görünümünde](kullanici-kabulu/2026-12-11/giris-telefon.png) form ilk sırada. 320, 390, 768, 1024 ve 1440 piksel genişlikte yatay taşma görülmedi. Her boyutta **Oturum aç** düğmesi kaydırmadan erişilebilir kaldı.

Boş form gönderildiğinde iki alanın da hata mesajı erişilebilirlik ağacında doğru alana bağlandı. Demo seçeneği kapalı bir yerel sunucuda rol seçiminin ve demo rozetinin görünmediği, normal parolalı girişin çalıştığı ayrıca doğrulandı.

## Testlerde bulunup düzeltilenler

| Sorun | Son doğrulama |
|---|---|
| Üst klasörün adı noktayla başladığında portal açılışı ve doğrudan sayfa adresleri 404 dönebiliyordu. | Uygulama HTML dosyasını yapılandırılmış web kökünden sunuyor. Ana sayfa, personel ve arşiv bağlantıları açıldı. Olmayan ve gizli statik dosyalar 404 vermeye devam etti. |
| FileHub'da açık sürüm kartı, belge işçisi metni çıkardıktan sonra “İşleme bekliyor” durumunda kalıyordu. | Aynı açık pencerede sürüm “Aranabilir” oldu ve dosya içeriğine ait sözcük aramayla bulundu. |
| Tamamlanmış dosya yüklemesi sayfa yenilenince yeniden seçim bekliyormuş gibi görünebiliyordu. | Tamamlanmış yüklemelerin tarayıcı kaydı temizleniyor. Sayfa yenilendikten sonra dosya ortak alanda kaldı ve devam ettirme paneli açılmadı. |

Ekran görüntülerinde [sekiz saatlik tevzi kaydı](kullanici-kabulu/2026-12-11/tevzi.png), [imzalanan dokümanın parmak izi](kullanici-kabulu/2026-12-11/belge-imzasi.png), [FileHub sürüm durumu](kullanici-kabulu/2026-12-11/filehub-surum.png) ve [çalışanın gördüğü kapanış](kullanici-kabulu/2026-12-11/mobil-kapali.png) yer alır. Görüntüler demo verisi içerir. Giriş bilgileri, sertifika anahtarı ve oturum kayıtları depoya eklenmedi.

## Diğer kontroller

| Kontrol | Sonuç |
|---|---|
| Birleşik ekran envanteri | 62/62. Menüler, örnek kayıtlar, rol geçişleri ve servis yanıtlarını bir arada kontrol eder. |
| FileHub regresyonu | 56 ayrı senaryo geçti. Sekiz normal grupta 51 senaryo çalıştı. Servis profili gerektiren 5 senaryo, belge işçisi ve ERP testleriyle kapsandı. Profillerde yeniden çalışan testler bir kez sayıldı. Bu paketin bazı hazırlıkları ve kontrolleri API kullanır. |
| Portal | Üretim derlemesi, TypeScript denetimi ve 18/18 regresyon testi geçti. |
| Yerel Docker üretim ortamı | Yeni imaj ve boş PostgreSQL ile migration tamamlandı. Sağlık ve doğrudan arşiv adresi HTTP 200, demo girişi HTTP 401 döndü. Üretim oturumu örnek hesap sunmadı. Test konteynerleri ve geçici veri birimi kaldırıldı. |
| FileHub | TypeScript ve ESLint denetimleri, Linux üretim derlemesi, 191/191 birim testi, 2/2 üretilen HTML testi ve 2/2 üretim açılış/içerik güvenliği testi geçti. |

Paketler arasında kapsam örtüşür. Canlı Nextcloud, Gmail, SGK, gerçek kurum sertifikası ve fiziksel iOS/Android cihazı bu yerel kabulün kapsamı dışındadır. Harici servis ayarları ve canlıya geçiş koşulları [birleşim rehberinde](BIRLESIM.md) açıklanır.

## Yerelde tekrarlama

Bağımlılıkların kurulu olduğu bu dalın ayrı bir kopyasında veya aynı kopyada aktif demo kapalıyken çalıştırın. vinext aynı kopyada eşzamanlı tek geliştirme sunucusu açar. Aşağıdaki profil, testi kişisel demo verisinden ayırır. Aynı makinede başka kopya açık kalacaksa her iki terminalde de [rehberdeki beş servis portunu](BIRLESIM.md) boş portlara ayarlayın.

İlk terminalde kurulum ve başlangıç için şu komutları kullanın.

```powershell
npm run demo:setup
npm exec --prefix filehub -- playwright install chromium
$env:MEDITECH_DEMO_PROFILE = 'ui-kabul'
npm run demo
```

Konsolda **Birleşik demo hazır** göründüğünde ikinci terminalde aynı profili seçin.

```powershell
$env:MEDITECH_DEMO_PROFILE = 'ui-kabul'
npm run demo:check
npm run demo:check:ui
npm run demo:stop
```

Kullanıcı senaryoları test kayıtları ekler. Sonuçlar ve görüntüler `.local/birlesik-demo-ui-kabul/kullanici-kabulu/<tur>/` altında kalır. Genel ekran envanterini önce çalıştırın. GitHub Actions bu sırayı örnek verinin yeniden başlatma karşılaştırmasından sonra uygular.
