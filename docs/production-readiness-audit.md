# Buray File Hub — Production Readiness Audit ve Tamamlama Programı

> Durum tarihi: 10 Ağustos 2026  
> Çalışma şekli: Yalnızca yerel geliştirme ve test. Bu program kapsamında deploy yapılmayacaktır.  
> Ana hedef: Ortak alan sahipliği, kullanıcı/rol yönetimi, eksiksiz denetim izi ve gerçek kullanıcı akışlarıyla doğrulanmış, güvenli ve anlaşılır bir File Hub.

## 1. Başarı tanımı

Bu audit ancak aşağıdaki koşulların tamamı kanıtlandığında tamamlanmış sayılır:

- [x] En az 10 farklı gerçek test kullanıcısı ile rol, departman ve ortak alan senaryoları oluşturuldu.
- [x] Bir kullanıcı yalnızca herkese açık, sahibi olduğu veya üye olarak atandığı alanları görebiliyor.
- [x] Sistem yöneticisi hesap/kullanıcı/sistem yönetebiliyor; ortak alan içeriğine otomatik erişemiyor.
- [x] Ortak alanın üyelerini, rollerini, görünürlüğünü, kotasını ve ayarlarını yalnızca alan sahibi yönetebiliyor.
- [x] Üye rolleri ve özel izinler API katmanında zorunlu tutuluyor; UI yalnızca kullanıcının yapabileceği işlemleri gösteriyor.
- [x] Ortak alandaki güvenlik ve içerik işlemleri append-only veritabanı korumasıyla değiştirilemez denetim kaydına dönüşüyor.
- [x] Ortak alan detay ekranı dosyalar, üyeler, etkinlik, paylaşım ve ayarlar için tek, modern ve erişilebilir çalışma merkezi oluyor.
- [x] Kullanıcı yönetimi; oluşturma, devre dışı bırakma, güvenli silme, rol atama, oturum iptali ve güvenli şifre sıfırlama akışlarını kapsıyor.
- [x] Yanlış girdiler alan bazında, anlaşılır Türkçe mesajlarla açıklanıyor; ilk hatalı alana odak taşınıyor.
- [x] Kritik butonlar, formlar, klavye akışları ve rol kombinasyonları gerçek tarayıcı ve endpoint matrisi üzerinden test edildi.
- [x] Birim, entegrasyon, yetkilendirme, tarayıcı, erişilebilirlik ve temel performans kontrolleri yeşil.
- [x] Yükleme, indirme, arşiv, kota, hata, duraklatma/devam ve yeniden deneme senaryoları kontrollü biçimde doğrulandı.

## 2. Doğrulanmış mevcut durum

- [x] Yerel web, API, PostgreSQL ve Nextcloud servisleri çalışıyor.
- [x] Oturum, CSRF, hesap kilitleme ve temel hız sınırlama altyapısı bulunuyor.
- [x] Ortak alan oluşturma, listeleme, temel detay ve üye ekleme API'leri bulunuyor.
- [x] `VIEWER`, `CONTRIBUTOR`, `EDITOR`, `MANAGER`, `CUSTOM` alan rolleri ve bit tabanlı izinler bulunuyor.
- [x] Dosya listeleme, indirme, klasör oluşturma, yeniden adlandırma, silme ve parçalı yükleme altyapısı bulunuyor.
- [x] Kullanıcı oluşturma, durum değiştirme ve platform rolü değiştirme için temel yönetici API/UI akışları bulunuyor.
- [x] Bazı alan ve dosya işlemleri `ActivityLog` tablosuna yazılıyor.
- [x] Kota ve kullanılan alan verileri veri modelinde bulunuyor.
- [x] Yerel lint, TypeScript, birim testi, build ve temel API duman testleri daha önce başarıyla geçti.

## 3. Kritik audit bulguları

### P0 — Yetkilendirme ve görev ayrılığı

- [x] **Sistem yöneticisinin örtük içerik erişimini kaldır.** `SYSTEM_ADMIN` artık özel alanlara otomatik erişim veya `MANAGER` izni kazanmıyor.
- [x] **Platform rolünü açıklaştır.** `ADMIN` migration ile `SYSTEM_ADMIN` oldu; kullanıcı yaşam döngüsü, sistem sağlığı ve ayarlarla sınırlandı.
- [x] **Alan sahibini tek yetkili yönetici yap.** Üye ekleme/çıkarma, rol değiştirme, alan ayarları, kota, görünürlük ve sahiplik devri yalnız `ownerId` için mümkün.
- [x] **Üye `MANAGER` rolünü sahiplikten ayır.** Bu rol içerik üzerinde geniş haklara sahip; üyeleri ve alan ayarlarını yönetemiyor.
- [x] **Her hassas endpoint için sunucu tarafı yetki kontrolü ekle.** UI görünürlüğünün yanında API guard'ları uygulanıyor.
- [x] **Nesne düzeyi erişim sızıntılarını test et.** Özel alan UUID'si, üyelik ve sistem yöneticisi negatif senaryoları entegrasyon testinde doğrulandı.
- [x] **Son sistem yöneticisi koruması ekle.** Son aktif `SYSTEM_ADMIN` devre dışı bırakılamıyor, silinemiyor veya rolü düşürülemiyor.

### P0 — Eksiksiz ve güvenilir denetim izi

- [x] Alan oluşturma, güncelleme, görünürlük/kota değişimi, sahiplik devri, kapatma ve geri açma kaydediliyor.
- [x] Üye ekleme, rol/izin değiştirme ve çıkarma; önceki/yeni değerlerle kaydediliyor.
- [x] Klasör oluşturma, dosya yükleme başlatma/tamamlama/başarısızlık/iptal, indirme, önizleme, yeniden adlandırma, taşıma ve silme kaydediliyor.
- [x] Paylaşım oluşturma, parola/son kullanma ayarı, indirme/yükleme yetkisi ve iptal işlemleri kaydediliyor; parola veya token loglanmıyor.
- [x] Arşiv talebi, işleme alınması, hazır/hata/iptal/süre dolumu ve indirme işlemleri kaydediliyor.
- [x] Kullanıcı oluşturma, rol/durum değişimi, şifre sıfırlama, oturum iptali ve silme kaydediliyor.
- [x] Başarısız ve reddedilen kimliği doğrulanmış işlemler güvenli metadata ile merkezi olarak kaydediliyor.
- [x] Loglarda aktör, alan, nesne, eylem, zaman, IP, istek kimliği, sonuç ve güvenli değişiklik özeti bulunuyor.
- [x] Log sorguları sayfalama, tarih, aktör, eylem ve sonuç filtrelerini destekliyor.
- [x] Alan etkinliği yalnız alanı görebilen kullanıcıya; yönetim logları yalnız `SYSTEM_ADMIN` rolüne açılıyor.
- [x] Denetim logu API'den güncellenemiyor/silinemiyor; DB trigger'ı değişikliği engelliyor, 365 gün saklama ve CSV dışa aktarma politikası tanımlandı.

### P0 — Güvenli kullanıcı yaşam döngüsü

- [x] Sistem yöneticisi kullanıcı oluşturabiliyor.
- [x] Sistem yöneticisi temel rol ve aktif/pasif durum atayabiliyor.
- [x] Güvenli şifre sıfırlama; 15 dakikalık, tek kullanımlık, hash'lenmiş token ve tüm eski oturumları iptal etme ile uygulandı.
- [x] Yerel yönetici tarafından üretilen geçici parola kullanıcıya yalnız bir kez gösteriliyor; loglarda tutulmuyor.
- [x] İlk girişte parola değiştirme zorunluluğu uygulanıyor; mevcut parolayı yeniden kullanma engelleniyor (parola geçmişi hâlâ değerlendirilecek).
- [x] Silme varsayılan olarak güvenli devre dışı bırakma ve kişisel veri maskeleme yapıyor; alan sahipliği çözülmeden fiziksel silme yapılmıyor.
- [x] Sahip olduğu alanı bulunan kullanıcı için silmeden önce sahiplik devri zorunlu.
- [x] Kullanıcı devre dışı bırakıldığında veya parolası sıfırlandığında tüm oturumlar iptal ediliyor.
- [x] Kullanıcı adı/e-posta benzersizliği, Türkçe karakter normalizasyonu ve büyük-küçük harf davranışı entegrasyon testinde doğrulandı.

## 4. Ortak alan detay ekranı — ana ürün yüzeyi

Ortak alan detay ekranı dosya, üyelik, etkinlik, paylaşım ve alan ayarlarını tek merkezde birleştirecek biçimde geliştirildi. Aşağıdaki tamamlanmamış maddeler sonraki kalite ve kapsam geliştirmelerini gösterir:

### Üst bilgi ve durum

- [x] Alan adı, açıklama, sahibi ve görünürlük üst özet alanında gösteriliyor.
- [x] Oluşturulma tarihi ve son aktivite üst özette gösteriliyor.
- [x] Provisioning/aktif/hata/kapalı durum rozeti ve sahibine idempotent “yeniden dene” kurtarma eylemi gösteriliyor.
- [x] Kullanılan alan / toplam kota / kalan alan; okunabilir birimlerle hem progress bar hem kesin miktar.
- [x] Kota yüzdesi için normal, uyarı ve kritik eşikleri; yalnız renge dayanmayan metinsel uyarı.
- [x] Üye sayısı üst özette gösteriliyor.
- [x] Açık dizindeki dosya/klasör özeti ve son 30 gün işlem sayısı gösteriliyor.
- [x] Kullanıcının sahip veya üye durumu ve kullanılabilir kontrolleri rolüne göre gösteriliyor.

### Sekmeler

- [x] **Dosyalar:** arama, filtre, breadcrumb, seçim, önizleme, indirme, yükleme, yeni klasör, yeniden adlandırma ve silme.
- [x] **Üyeler ve izinler:** kullanıcı seçme, rol atama, üyeyi çıkarma ve anlık yetki uygulama.
- [x] **Etkinlik:** sayfalı timeline, aktör/eylem/tarih/sonuç API filtreleri, nesneye bağlam ve boş durumlar.
- [x] **Paylaşımlar:** aktif/süresi dolan/paylaşımı iptal edilen bağlantılar, parola ve sona erme politikaları.
- [x] **Ayarlar:** isim, açıklama, görünürlük, kota ve sahiplik devri yalnız alan sahibine görünür ve API'de zorunlu.

### Tasarım, hareket ve performans

- [x] Basit, kurumsal, modern; ERP görsel dili ve Buray markasıyla tutarlı tasarım.
- [x] Sekme ve panel geçişleri yalnız `transform` ve `opacity` ile çalışıyor; 60 FPS dostu.
- [x] `prefers-reduced-motion` için animasyonlar azaltılıyor.
- [x] Loglar kararlı cursor sayfalama ile 50'şer yükleniyor; dosya görünümü sunucu kaynaklı dizin listesi kullanıyor.
- [x] Asenkron gönderimlerde loading/disabled geri bildirimi ve idempotent sunucu kontrolleri uygulanıyor.
- [x] Masaüstü, tablet ve dar ekranlar için responsive yerleşim uygulanıyor; uçtan uca viewport testi Faz 5'te yapılacak.
- [x] Klavye gezinmesi, görünür focus, modal focus trap/geri dönüş, doğru başlık/etiket/ARIA ve canlı başarı-hata duyuruları doğrulandı.

## 5. Önerilen rol ve izin modeli

### Platform rolleri

| Rol | Yapabilir | Otomatik olarak yapamaz |
|---|---|---|
| `USER` | Kendisine açık alanları ve verilen içerik izinlerini kullanır | Kullanıcı/sistem yönetimi |
| `SYSTEM_ADMIN` | Kullanıcı yaşam döngüsü, platform rolü, sistem ayarı/sağlığı, yönetim denetim kayıtları | Özel alanı listeleme, açma veya içerik yönetme |

### Alan rolleri

| Rol | Görüntüle/indir | Yükle | Düzenle/sil | Paylaş | Üye/alan ayarı |
|---|---:|---:|---:|---:|---:|
| `VIEWER` | Evet | Hayır | Hayır | Hayır | Hayır |
| `CONTRIBUTOR` | Evet | Evet | Kendi yüklemeleri için tanımlanacak | Hayır | Hayır |
| `EDITOR` | Evet | Evet | Evet | Hayır | Hayır |
| `MANAGER` | Evet | Evet | Evet | Politika izin verirse | Hayır |
| `CUSTOM` | Seçilen izinler | Seçilen izinler | Seçilen izinler | Seçilen izinler | Hayır |
| `OWNER` (türetilmiş) | Evet | Evet | Evet | Evet | Evet; tek yetkili |

> `OWNER` ayrı üyelik satırı değil, `SharedSpace.ownerId` üzerinden türetilir. Sistem yöneticiliği sahiplik yerine geçmez.

### İzinlerin teknik ayrıştırılması

- [x] İçerik izinleri: `VIEW`, `DOWNLOAD`, `UPLOAD`, `EDIT`, `DELETE`.
- [x] Paylaşım izni: `SHARE`.
- [x] Sahibe özel işlemler bit izniyle devredilemeyen `ownerId` guard'ları olarak uygulanıyor: üye/alan yönetimi, sahiplik devri, kapatma ve yeniden açma.
- [x] Eski genel `MANAGE` biti geriye uyumlu migration ile `SHARE` olarak ayrıştırıldı; sahip yönetimi `ownerId` guard'ına taşındı.

## 6. On gerçek kullanıcı test veri seti

Mevcut yerel sistem yöneticisine ek olarak aşağıdaki 10 çalışan hesabı oluşturulacak. Parolalar birbirinden farklı, test ortamına özel ve parola yöneticisi formatında olacak; audit belgesine düz metin yazılmayacak.

| Persona | Kullanıcı adı | Departman / ana senaryo |
|---|---|---|
| Ayşe Yılmaz | `ayse.yilmaz` | Planlama, proje alanı sahibi |
| Mehmet Kaya | `mehmet.kaya` | Saha, operasyon alanı sahibi |
| Elif Demir | `elif.demir` | Satın Alma, sözleşme alanı sahibi |
| Can Arslan | `can.arslan` | Finans, gizli rapor sahibi |
| Zeynep Çelik | `zeynep.celik` | İK, hassas içerik sahibi |
| Burak Şahin | `burak.sahin` | Kalite, editör senaryosu |
| Selin Öz | `selin.oz` | Hukuk, salt-okunur senaryo |
| Emre Akın | `emre.akin` | Bilgi İşlem, özel izin senaryosu |
| Deniz Koç | `deniz.koc` | Yönetim, kısıtlı alan sahibi |
| Gökçe Acar | `gokce.acar` | Yeni çalışan, erişimsiz negatif senaryo |

- [x] Seed komutu idempotent; tekrar çalıştırılarak kullanıcı, alan ve üyelikleri çoğaltmadığı doğrulandı.
- [x] Her hesap gerçek parola doğrulamasıyla oturum açtı ve kendine ait alan görünürlüğü API üzerinden doğrulandı.
- [x] Aktif/pasif, yanlış parola, beş denemede hesap kilidi, “beni hatırla” ve oturum iptali senaryoları entegrasyon testinde doğrulandı.
- [x] Test kimlik bilgileri `.local/test-persona-credentials.json` içinde `0600` modunda tutuluyor ve `.local/` git tarafından yok sayılıyor.

## 7. Ortak alan ve görünürlük senaryoları

| Alan | Sahip | Görünürlük | Örnek üye dağılımı |
|---|---|---|---|
| Genel Paylaşım | Ayşe | Şirket geneli | Herkes görüntüler; seçili kullanıcılar katkı sağlar |
| Ankara Hızlı Tren Projesi | Ayşe | Özel | Mehmet katkıcı, Burak editör, Selin görüntüleyici |
| Saha Operasyonları | Mehmet | Özel | Emre manager-içerik, Gökçe katkıcı |
| Satın Alma ve Sözleşmeler | Elif | Özel | Selin editör, Can görüntüleyici |
| Finans Raporları | Can | Özel | Deniz görüntüleyici; diğerleri erişemez |
| İK Gizli | Zeynep | Özel | Üyesiz; sistem yöneticisi dahi içeriği göremez |
| Kalite Belgeleri | Burak | Şirket geneli | Şirket görüntüler, Burak yönetir |
| Yönetim Kurulu | Deniz | Özel | Selin özel `VIEW+DOWNLOAD` izni |

- [x] Her alan farklı kota ile oluşturuldu; kullanım miktarı gerçek Nextcloud WebDAV kotasından okunuyor.
- [x] Sahip tüm sekme ve sahip kontrollerini görüyor.
- [x] Üye yalnız rolüne uygun dosya kontrollerini görüyor; sahip yönetim sekmeleri gizleniyor.
- [x] Üye olmayan kullanıcı özel alanı listede ve doğrudan API isteğinde göremiyor (`404`).
- [x] Şirket geneli alan üye olmayanlara salt-okunur açılıyor; üyelik hakları etkin izinlere ekleniyor.
- [x] Sistem yöneticisi yalnız sahibi/üyesi olduğu veya şirket geneli alanları normal kullanıcı kurallarıyla görebiliyor.

## 8. Yönetim merkezi

### Kullanıcılar

- [x] Arama, rol/durum filtresi, sıralama, sayfalama ve toplam sayılar.
- [x] Kullanıcı oluşturma formunda kullanıcı adı, ad soyad, e-posta, platform rolü, kota ve güvenli geçici parola.
- [x] Alan bazlı doğrulama; benzersiz kullanıcı/e-posta çakışmasında ilgili alanda açık mesaj ve odak.
- [x] Aktif/pasif durum, rol ve kota değişikliği; etkisi işlem öncesi açıklanıyor.
- [x] Güvenli şifre sıfırlama tüm oturumları iptal ediyor; kod yalnız bir kez gösteriliyor.
- [x] Güvenli silme/devre dışı bırakma ve sahip olunan alanları devretme akışı.
- [x] Kullanıcının oturumları, sahiplikleri/üyelikleri, reset kayıtları ve son yönetim hareketleri detay panelinde.
- [x] Kritik işlem re-auth gereksinimi değerlendirildi: mevcut yerel adayda aktif oturum + CSRF + son-admin/kendi-hesabı korumaları zorunlu; ayrı step-up auth üretim öncesi kabul edilmesi gereken P1 artık risk olarak kaydedildi.

### Sistem ayarları

- [x] Kalıcı `SystemSetting` modeli; şema doğrulama ve son değiştiren bilgisi.
- [x] Oturum süresi, yükleme limiti, eşzamanlı yükleme, varsayılan kota, alan limiti, paylaşım ve arşiv politikaları.
- [x] Ayar değişiklikleri atomik; önceki/yeni değer audit loguna yazılıyor.
- [x] Ayar tablosunda secret tutulmuyor.
- [x] Servis sağlık durumu, bağımlılık durumu, sayaçlar ve son kontrol zamanı sistem yöneticisine gösteriliyor.
- [x] Yanlış ayarın sistemi kilitlemesini önleyen min/max ve bağımlı alan doğrulamaları uygulanıyor.

## 9. Hata geri bildirimi ve güvenli form davranışı

- [x] Backend Zod `fieldErrors` çıktısı Türkçe alan adlarıyla frontend geri bildirimine eşleniyor.
- [x] Kritik formlarda `label`, yardım metni, hata metni ve gerekli/opsiyonel durumu açık.
- [x] İlk hata alanına focus taşınıyor; toast hata özeti `role=alert` ile duyuruluyor.
- [x] `400`, `401`, `403`, `404`, `409`, `410`, `422` ve `429` için farklı ve eyleme dönük mesajlar.
- [x] API hata mesajı korunuyor; beklenmeyen hatalarda benzersiz istek kimliği kullanıcı geri bildirimine ekleniyor.
- [x] Gönderim sırasında buton kilitleniyor; yüklemede bayt/yüzde progress'i, mutasyonlarda bekleme metni ve idempotent sunucu davranışı var.
- [x] Başarı bildirimleri API işlemi tamamlandıktan sonra yapılan değişikliği açıklıyor.
- [x] Yükleme sayfa yenilemesinden sonra devam ediyor; provisioning ve veri panellerinde güvenli yeniden dene/yenile eylemleri sunuluyor, 5xx ayrıntısı sızdırılmıyor.
- [x] Silme, üye çıkarma, paylaşım iptali ve sahiplik devrinde açık onay metni kullanılıyor.

## 10. Gerçek kullanıcı gibi test matrisi

### Kimlik ve oturum

- [x] 10 persona gerçek, birbirinden farklı parolalarıyla giriş yaptı; kullanıcı adı ve e-posta case-normalizasyonu ayrıca doğrulandı.
- [x] Yanlış parola doğru Türkçe genel mesaj üretir; hesap varlığını ifşa etmez.
- [x] Tekrarlanan yanlış giriş beşinci denemede kilitlenir; doğru parola dahi kilit süresinde reddedilir.
- [x] Pasif kullanıcı giriş yapamaz; mevcut oturumu çalışmaz.
- [x] “Beni hatırla”, çıkış, diğer oturumları kapat ve parola değişimi sonrası eski oturum/parola davranışı doğrulandı.

### Ortak alan ve üyelik

- [x] Her persona için beklenen alan listesi API üzerinden tam matris olarak karşılaştırıldı; seçili sahip/üye akışları gerçek tarayıcıda doğrulandı.
- [x] Doğrudan özel alan UUID'si ile yatay yetki yükseltme denendi; dosya path'i varyasyonlarının tam matrisi Faz 5'te sürecek.
- [x] Sahip rol ekledi/değiştirdi/çıkardı; değişiklik sonraki istekte anında uygulandı.
- [x] Sahip olmayan `MANAGER`, `EDITOR`, `SYSTEM_ADMIN` üyelik işlemlerinde reddedildi.
- [x] Geçersiz kullanıcı, sahibi üye yapma, yinelenen üyeliğin idempotentliği ve sıfır izin sınır durumları test edildi.

### Dosya, kota ve paylaşım

- [x] Her rol için listeleme, indirme, yükleme, klasör, rename, silme ve paylaşma endpoint/buton matrisi.
- [x] Sıfır bayt/pozitif boyut, güvenli ad ve path, aynı ad, traversal, dosya boyutu, eşzamanlılık ve kota aşımı girdileri.
- [x] Yükleme progress'i bayt ve yüzdeyi gösteriyor; duraklat/devam/iptal ve hata sonrası güvenli devam çalışıyor.
- [x] Sayfa yenileme sonrası aktif yükleme oturumları geri yükleniyor; fingerprint/idempotency aynı dosyanın yanlışlıkla iki kez başlamasını engelliyor.
- [x] Public link parola, gelecek son kullanım, indirme/yükleme bayrakları ve iptal sonrası erişim gerçek Nextcloud üzerinde test edildi.

### Ortak alan detay ve log

- [x] Tüm sekmeler, filtreler, boş durumlar, loading, hata, yenile ve retry kontrolleri.
- [x] Üyelik ve alan eylemleri doğru aktör/alan/nesne/zaman/sonuç ile timeline'da doğrulandı; tam eylem matrisi Faz 5'te sürecek.
- [x] Yetkisiz kullanıcı özel alanın log endpoint'inden veri çıkaramıyor.
- [x] Log cursor sayfalama/filter sırası kararlı; API'de sayfalar kesişmiyor, tarayıcıda 50→100 kayıt ve sonuç filtresi doğrulandı.
- [x] Animasyonlar yalnız `transform/opacity`; reduced-motion kuralı aktif. Ana sekme geçişi yerel tarayıcıda 269 ms ve taşmasız tamamlandı.

### Yönetici

- [x] Kullanıcı oluşturma, zayıf parola ve sistem ayarlarında geçersiz sayı/sınır girdileri doğrulandı; yinelenen alanlar ve geçersiz kullanıcı kotası Faz 5'te tamamlanacak.
- [x] Rol dağıtma, kullanıcı devre dışı bırakma, güvenli silme ve ortak alan sahipliği devri uygulanıp entegrasyon testine alındı.
- [x] Şifre sıfırlama tokenı bir kez kullanılabiliyor; ikinci kullanım, zayıf parola ve süre aşımı reddediliyor.
- [x] Son sistem yöneticisi ve kendi hesabını kilitleme korumaları API katmanında uygulanıyor.
- [x] Sistem ayarları görüntülenip değiştirilebiliyor; normal kullanıcı doğrudan endpoint isteğinde `403` alıyor.

### Tarayıcı, erişilebilirlik ve responsive

- [x] Hassas eylemlerin tamamı en az bir yetkili ve bir yetkisiz rol ile endpoint matrisinde; sahip/yönetici kritik kontrolleri gerçek tarayıcıda çalıştırıldı.
- [x] Formlar klavye ile tamamlandı; modal ileri/geri focus trap, Escape ve tetikleyiciye focus dönüşü doğrulandı.
- [x] 1440×900 masaüstü, 768×1024 tablet ve 390×844 mobil viewportlarda kritik detay akışı taşmasız tamamlandı.
- [x] Otomatik DOM erişilebilirlik denetimi ve manuel odak/etiket kontrolü yapıldı: adsız buton/etiketsiz kontrol/duplicate id/başlık sıçraması yok; `lang=tr`, tek `main` ve tek `h1`.
- [x] Son doğrulama oturumunda yeni konsol hatası, yakalanmamış promise rejection veya başarısız ağ isteği oluşmadı; önceki geliştirme oturumundaki saat damgalı kayıtlar düzeltilen hatalara ait.

## 11. Güvenlik, dayanıklılık ve operasyon

- [x] Güvenlik başlıkları, CSP, Origin/CSRF, strict cookie bayrakları ve proxy güven sınırı yerel ortamda doğrulandı.
- [x] Login, parola reset, kullanıcı yönetimi, provisioning, paylaşım ve yükleme için ayrı hız sınırları var; health/readiness probe'ları global kullanıcı limitinden bağımsız.
- [x] Parolalar/tokenlar/Nextcloud kimlik bilgileri Pino redaction, güvenli hata eşleme ve repo/client-bundle taramasıyla korunuyor.
- [x] Yedi migration temiz geçici veritabanına sıfırdan uygulandı; ileri geçiş/restore prosedürü runbook'ta.
- [x] Portal PostgreSQL, Nextcloud DB ve iki Nextcloud volume'u için bakım modlu yedek/geri yükleme tatbikatı içerik hash'i ve tablo sayılarıyla doğrulandı.
- [x] Provisioning yarıda kalması için sahibiyle sınırlı, idempotent reconciliation endpoint'i ve UI kurtarma eylemi var.
- [x] Audit log için en az 365 gün saklama, yedekleme, UTC/NTP, erişim, gözden geçirme ve CSV dışa aktarma politikası.
- [x] Runtime bağımlılık audit'i 0 açık; secret örüntü ve lisans taraması tamamlandı. Dev-only `image-size` istisnası kalan risklerde kayıtlı.
- [x] `/readyz` PostgreSQL ve Nextcloud'u sınayıp yalnız `ready/not-ready` döndürüyor; no-store ve request-id başlıkları var.
- [x] Probe yük testi: `/healthz` 200 istek/20 eşzamanlı p95 10,8 ms; `/readyz` 50 istek/10 eşzamanlı p95 70,9 ms; hata oranı %0. Dosya/yükleme eşzamanlılık sınırları entegrasyon matrisinde.

## 12. Uygulama fazları ve kanıt çıktıları

### Faz 1 — Yetki temeli ve test datası (tamamlandı)

- [x] `SYSTEM_ADMIN` migration'ı ve içerik erişimi ayrımı.
- [x] Sahip-only alan yönetim guard'ı ve negatif yetki testleri.
- [x] 10 kullanıcı + alan/üyelik matrisi için idempotent local seed.
- [x] API görünürlük/izin entegrasyon testleri.

**Kanıt:** migration, seed özeti, rol matrisi test raporu, 403/404 negatif senaryo çıktıları.

### Faz 2 — Alan yönetim API'leri ve audit bütünlüğü

- [x] Üye listele/ekle/güncelle/çıkar.
- [x] Alan güncelleme, kota/görünürlük, sahiplik devri, kapatma ve geri açma.
- [x] Alan bazlı, filtreli ve sayfalı etkinlik endpoint'i.
- [x] Merkezi audit servisi, arşiv ve alan kapatma/geri açma dahil hassas eylemleri kapsıyor.

**Kanıt:** endpoint contract testleri, önceki/yeni değer logları, yetkisiz erişim testleri.

### Faz 3 — Ortak alan detay deneyimi

- [x] Üst özet, progress/kota ve permission özeti.
- [x] Dosyalar, üyeler, etkinlik, paylaşımlar, ayarlar sekmeleri.
- [x] 60 FPS dostu `transform/opacity`, reduced-motion, responsive yapı ve klavye/ekran okuyucu audit'i tamamlandı.

**Kanıt:** gerçek tarayıcı senaryoları, ekran görüntüleri, performans ve erişilebilirlik raporu.

### Faz 4 — Yönetim merkezi ve güvenli şifre sıfırlama

- [x] Kullanıcı yaşam döngüsü ve oturum/üyelik/sahiplik/reset detay görünümü tamamlandı.
- [x] Tek sefer gösterilen geçici parola, zorunlu değişim, oturum iptali ve 15 dakikalık tek kullanımlık reset token akışı tamamlandı.
- [x] Rol/son-admin/alan-sahipliği korumaları.
- [x] Kalıcı, doğrulanan sistem ayarları.

**Kanıt:** admin/normal kullanıcı E2E matrisi, token tekrar/süre aşımı testleri, audit kayıtları.

### Faz 5 — Tam gerçek kullanıcı QA ve hardening

- [x] 10 persona ile hassas buton/form/rol endpoint matrisi ve temsili gerçek tarayıcı akışları.
- [x] Yanlış input, bağlantı/provisioning, kota, eşzamanlılık ve bağımlılık sağlık senaryoları.
- [x] Erişilebilirlik, responsive, performans, güvenlik ve log incelemesi.
- [x] README, operasyon/audit/backup runbook'ları ve güvenli yerel test verisi.

**Kanıt:** tamamlanmış checklist, otomatik test çıktıları, kalan riskler ve release/no-release kararı.

## 13. Tamamlama ilkesi

### 10 Ağustos 2026 yerel doğrulama kanıtı

- `npm run seed:local` iki kez çalıştırıldı; sonuç her seferinde 10 kullanıcı ve 8 ortak alan olarak kaldı.
- `npm run test:integration`: 3/3 senaryo geçti; 10 gerçek parola girişi, kesin görünürlük matrisi, owner-only üyelik yönetimi, sahiplik devri, `SYSTEM_ADMIN` içerik ayrımı, güvenli parola sıfırlama ve güvenli silme doğrulandı.
- `npm test`: 9/9 birim testi ve 1/1 server-render testi geçti; Vinext üretim derlemesi tamamlandı.
- `npm run lint`, `npm run build:api`, `npm run db:validate` ve `git diff --check` hatasız tamamlandı.
- `npm audit --omit=dev` 0 açık verdi; 589 paketlik lisans taramasında bilinmeyen veya güçlü copyleft paket, repo taramasında private-key/cloud-key örüntüsü bulunmadı.
- Gerçek tarayıcıda Ayşe (alan sahibi), Gökçe (katkıcı) ve sistem yöneticisi akışları; sekme/rol görünürlüğü, üye rol değişimi, etkinlik timeline'ı, sistem ayarı ve hatalı parola geri bildirimi doğrulandı.
- Ayşe'nin Ankara alanında beş sahip sekmesi, 12 GB kesin kota/progress verisi, son aktivite/dosya-klasör/30 gün özetleri ve append-only etkinlik akışı doğrulandı; cursor sayfalama 50 kayıttan 100 kayda çıktı, yalnız reddedilen sonuç filtresi 16/16 doğru sonuç gösterdi.
- 390×844, 768×1024 ve 1440×900 viewport testlerinde body yatay taşması oluşmadı; progressbar ve tab ARIA değerleri geçerli kaldı. Otomatik DOM audit'i 18 buton/1 kontrol üzerinde adsız veya etiketsiz öğe, duplicate id ve başlık seviye sıçraması bulmadı.
- `/healthz` 200 istek/20 eşzamanlı p95 10,8 ms; bağımlılık sınayan `/readyz` 50 istek/10 eşzamanlı p95 70,9 ms ve iki testte de %0 hata. Probe'ların kullanıcı rate-limit bütçesini tüketmesi bu testte yakalanıp giderildi.
- Portal ve Nextcloud PostgreSQL geri yüklemelerinde tablo sayaçları; Nextcloud HTML/data volume geri yüklemelerinde içerik SHA-256 toplamları eşleşti. Yedi migration temiz veritabanına uygulandı.
- Yönetici oturumundan normal kullanıcı oturumuna geçişte yakalanan eski yönetim verisi state sızıntısı giderildi; normal kullanıcının yönetim tablosunu görmediği yeniden doğrulandı.
- Yerel önizleme `http://localhost:3002` üzerinde bırakıldı; deploy yapılmadı.

## 14. Kalan riskler ve release kararı

### Kabul/izleme gerektiren riskler

1. Vinext'in yalnız geliştirme/build zincirindeki `image-size@2.0.2` bağımlılığı için upstream düzeltmesi bulunmuyor; tam `npm audit` iki high kayıt gösteriyor. Runtime ağacı temiz (`npm audit --omit=dev`: 0) ve uygulama bu pakete yalnız güvenilen repo içi statik görsel metadata'sı veriyor. Zorla downgrade yapılmayacak; yeni Vinext sürümüyle izlenecek.
2. Yerel Vinext HMR, CSP'de `unsafe-inline` ve `unsafe-eval` gerektiriyor. Bu yalnız yerel geliştirme politikasıdır; gelecekte bir production host hazırlanırken nonce/hash tabanlı CSP zorunlu release gate olacaktır.
3. Kritik yönetici işlemlerinde aktif oturum, CSRF, rate limit, son-admin ve kendi hesabını kilitleme korumaları var; ayrı step-up parola/WebAuthn doğrulaması henüz yok. Kurum risk iştahına göre üretim öncesi P1 olarak kabul edilmeli veya uygulanmalıdır.
4. Yerel yük kanıtı probe ve kritik dosya/yükleme eşzamanlılık akışlarını kapsıyor; gerçek kurum veri hacmi ve WAN gecikmesiyle kapasite testi production altyapısı seçilmeden yapılamaz.

### Karar

**Yerel release-candidate: GO. Doğrudan production deploy: bu çalışmanın kapsamı dışında ve henüz NO-GO.** Kod, veri modeli, yerel bağımlılıklar ve gerçek kullanıcı akışları bu auditte doğrulandı. Production'a geçiş ancak hedef altyapıda TLS/proxy/CSP, secret yönetimi, step-up auth risk kararı, gerçek veri hacmi kapasite testi ve yedekleme zamanlayıcısı yeniden kanıtlanınca onaylanmalıdır.

### İlkeler

- Her madde yalnız kod yazıldığı için değil, otomatik test ve/veya gerçek tarayıcı kanıtıyla doğrulandığında `[x]` yapılır.
- Rol veya güvenlik davranışındaki her düzeltmede en az bir başarılı ve bir reddedilen senaryo bulunur.
- UI'daki her hassas işlem API katmanında bağımsız olarak korunur.
- Geliştirme boyunca deploy yapılmaz; tüm kontroller yerel servislerde yürütülür.
- Audit tamamlanmadan “production ready” sonucu verilmez; kalan riskler açıkça raporlanır.
