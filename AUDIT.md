# Buray Portal ürün ve mimari değerlendirmesi

**10 Aralık 2026 · `sila` dalı.** Bu değerlendirme, `d83f24e` ile eklenen kurum ve işyeri modelini, web portalının sol menüsünü ve ilk Expo çalışan akışını kapsar. Bu belge pilot kararını ve dayandığı kontrolleri kaydeder. Kurulum komutları [README](README.md), uzun vadeli tasarım [mimari plan](MIMARI.md) içindedir.

## İlk hedef

Buray’ın Merkez ve Saha işyerlerinde bir çalışanın tehlikeyi bildirdiği, yetkili uzmanın değerlendirdiği ve gerekiyorsa kalite ekibinin düzeltici faaliyeti kapattığı tek bir süreci çalıştırmak istiyoruz. Çalışan tekrar baktığında sonucunu görebilmeli. İkinci bir firma aynı portala katıldığında yalnızca kendi personeli, işyerleri ve belgelerine erişebilmeli. Kalite kayıtlarının sahibi portaldır. Bimser QDMS süreç tasarımına, İşmatik ise çalışan deneyimine örnektir.

## Mimarimiz ve karar gerekçeleri

| Karar | Pilot için gerekçe |
| --- | --- |
| Yönetici için React web, çalışan için React Native + Expo | Yönetici personel, yetki ve iş listeleriyle çalışır. Çalışan telefonda birkaç adımda kayıt açar. Ekranlar ayrı gelişirken veri biçimleri ve doğrulamalar ortak TypeScript/Zod paketinde tutulabilir. [Ortak sözleşmeler](packages/contracts/src/index.ts) |
| Express içinde iş alanlarına ayrılmış tek sunucu uygulaması | İK, Doküman, İSG ve Kalite aynı kimlik ve işyeri üzerinden çalışır. Yetki ve durum geçişi bir kez sunucuda uygulanır. Web ve mobil aynı sonucu alır. [API giriş noktası](apps/api/src/app.ts) |
| PostgreSQL’de kurum sınırı, API’de işyeri ve işlem yetkisi | Bir firmanın kayıtları sorgu düzeyinde ayrılır. Aynı firmanın iki işyerinde de görev ve yetki ayrı verilebilir. Tarihli personel görevlendirmesi ile bir hesabın kayıtları açma yetkisi iki ayrı ilişkidir. [Veri ve erişim modeli](apps/api/README.md) |
| Web ve API için Docker imajı, PostgreSQL için kalıcı birim | Sunucu sürümü değişirken kayıtlar ve oturumlar korunur. Mobil paket bağımsız yayımlanacağı için eski mobil istemciyle API uyumu ayrıca sınanmalıdır. [Compose tanımı](compose.yaml) |

## Bugünkü durum ve bulgular

| Alan | Kanıt | Geliştirme açısından sonuç |
| --- | --- | --- |
| İK ve doküman temeli | İzin kararları, puantaj dağıtımı, doküman sürümü, bağımsız onay ve teslimat PostgreSQL üzerinde HTTP testleriyle kapsanıyor. [İş akışı testleri](tests/workflows.test.ts) | İzin ve belge işlemlerinde mevcut modülleri kullan. |
| Yönetici portalı | Önceki yerel Docker provasında Merkez ve Saha personel atamaları yenilemeden sonra korundu. Uzmanın Saha erişimi kaldırılınca açık oturumdaki doğrudan kayıt isteği 404 döndü. Merkez değerlendirmesi kaydedildi. [Yönetici provası](apps/web/README.md#merkez-ve-saha-için-yönetici-provası) | İşyeri yetkisi için ilk kabul ölçütü yerelde karşılandı. |
| İSG ve kalite | Ramak kala → değerlendirme → faaliyet → kanıt → bağımsız kapanış akışı çalışıyor. İncelemede bildirimin listesinde kapanıştan sonra da “Faaliyet açıldı” gösterildiği görüldü. | Bu geliştirmede ortak yanıta faaliyet durumu eklendi. Bildirim listesi ve detayı aynı durumu gösteriyor. Kanıt ve doğrulama metinleri kalite modülünün erişim kurallarına tabi. [İSG sorgusu](apps/api/src/modules/safety/routes.ts) · [Portal ekranı](apps/web/src/modules/operations/pages.tsx) |
| Kurulabilir çalışan uygulaması | İlk Expo istemcisi cihaz oturumuyla giriş, yetkili işyeri seçimi, ramak kala gönderimi ve kişisel kaydın son durumunu yeniden okuma akışını içerir. [Mobil kurulum ve kabul senaryosu](apps/mobile/README.md) | Android emülatöründe ve iPhone simülatöründe yerel API ile doğrulandı. Fiziksel telefon provası pilot öncesinde açık. |
| Vardiya | Bugün günlük puantaj tutuluyor. Vardiya planı, iki kanallı hatırlatma, konumlu giriş ve otomatik kapanış tasarım aşamasında. [Vardiya tasarımı](MIMARI.md#vardiya-otomasyonu) | SMS ve anlık bildirim teslimi, GPS sonucu, otomatik çıkış ve onaylı çalışma süresi ayrı olaylar olarak sınanmalı. |

## İlk mobil akışın kabul kaydı

**9 Aralık 2026.** Bu teslimin hedefi çalışanın yetkili olduğu işyerinde ramak kala bildirimi oluşturması ve uygulamayı yeniden açtığında aynı bildirimin güncel durumunu görmesidir. Prova yerel Docker API’si ve PostgreSQL üzerinde, yalnızca Merkez’e erişebilen örnek bir çalışanla yapıldı. Uzman, uygulama kapalıyken kendi oturumundan portalın kullandığı değerlendirme API'sini çağırdı.

| Ortam | Gözlenen sonuç |
| --- | --- |
| Android emülatörü, Expo Go | Çalışan Merkez’de **#3** numaralı bildirimi gönderdi ve “İnceleme bekliyor” durumunu gördü. Uygulama işlemi sonlandırılıp yeniden başlatılınca aynı oturumda **#3**, “Değerlendirildi” durumu ve uzmanın metni göründü. |
| iPhone 17 simülatörü, Expo Go | Aynı adımlar **#4** numaralı bildirimle tamamlandı. Yeniden giriş gerekmeden aynı numara, güncel durum ve uzman metni okundu. |
| Fiziksel telefon | Kullanıcının seçimiyle bu tur simülatörlerle tamamlandı. Pilot öncesinde aynı senaryo gerçek telefonda uygulanacak. |
| Sunucu yetkileri | PostgreSQL iş akışı testlerinde kişisel liste başka kullanıcının kaydını göstermedi. İşyeri yetkisi kaldırıldığında kişisel liste isteği 404 döndü. |

Mobil tip denetimi ve her iki platformun Expo paket dışa aktarımı başarılı. [Cihazda tekrarlama adımları](apps/mobile/README.md#cihaz-kabulü)

## Web menüsünün kabul kaydı

Masaüstü ve telefon genişliğinde İSG başlığı açıldığında **Ramak kala bildirimleri**, Kalite başlığı açıldığında **Düzeltici faaliyetler** doğrudan başlığın altında göründü. Başlığı açıp kapatırken mevcut sayfa korundu. Alt işlem seçildiğinde ilgili listeye geçildi. [Portal menüsü](apps/web/README.md)

## Bu geliştirmede doğrulama

- 10 Aralık 2026 tarihinde `npm run build` web/API derlemesini, `npm --prefix apps/mobile run typecheck` mobil tip denetimini tamamladı. `npm test` geçici PostgreSQL üzerinde 16 başarılı test raporladı.
- Mevcut İSG/kalite testine dört kontrol eklendi. Çalışan bildiriminde faaliyet açılmadan önce boş durum, atamadan sonra açık faaliyet, kanıttan sonra doğrulama beklenmesi ve bağımsız onaydan sonra kapanış okunuyor. Durum mevcut kalite kaydından türetilir. Ek tablo veya geçmiş veri taşıma işlemi gerekmez.
- İzole Docker provasında önceki yerel pilot imajı ile bu çalışma ağacından derlenen imaj kullanıldı. Sunucu bildirimi yazdıktan sonra HTTP yanıtı kesildi. Aynı oturumla yeni sürüme gönderilen tekrar aynı kaydı döndürdü. Trafik eski sürüme alındığında kayıt tek kaldı ve yeniden okundu. 49 oturum yoklaması başarılı oldu. [Prova betiği](scripts/rehearse-release.mjs)
- Kurulabilir mobil sürümün gerçek cihaz kabulü, yük altında kapasite ve yedekten geri yükleme ayrı doğrulama işleridir.

## Bundan sonra hangi sırayla geliştireceğiz?

| Teslim | Tamamlandığını ne gösterecek? |
| --- | --- |
| 1. Çalışanın ilk mobil akışı | Örnek çalışan iOS ve Android’de giriş yapar, yetkili işyerini seçer, ramak kala bildirir ve uygulamayı kapatıp açınca aynı numaralı kaydı bulur. Uzmanın webde yaptığı işlem çalışanın ekranına yansır. Bu akışın simülatör sonuçları yukarıdadır. Çalışanın izin talebi ve birleşik talep listesi sonraki mobil geliştirmedir. |
| 2. Pilot öncesi sürüm provası | Açık mobil oturumla gönderim sırasında eski sunucudan yenisine geçilir. Yanıt kaybolduğunda aynı işlem kimliğiyle tekrar denenir. Geri dönüşten sonra da veritabanında tek bildirim vardır ve çalışan kaydı yeniden açar. |
| 3. Vardiya pilotu | 09.00 vardiyası için 08.50’de SMS ve push işleri ayrı ayrı oluşur. Girişte işyeri doğrulanır. 18.00’de hâlâ açık olan kayıt sistem kapanışı olarak işaretlenir. İK fiilî mesai düzeltmesini gerekçesiyle inceleyebilir. Öncesinde konum ve telefon verisinin amacı, erişimi ve saklama süresi kurumla netleştirilir. |

Bir sonraki değerlendirmede bu tabloya ilgili test veya cihaz provası, tarih ve gözlenen sonuç eklenir. Böylece ekip, tasarım kararıyla denenmiş işlevi aynı README zincirinden takip edebilir.
