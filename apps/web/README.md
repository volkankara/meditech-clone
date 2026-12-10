# Portal arayüzü

Masaüstünde açık gri sol menü Yeni işlem, Ana sayfa, Çalışanlar, İzinler, İSG ve Kalite ile başlar. İSG başlığına tıklanınca hemen altında **Ramak kala bildirimleri**, Kalite başlığına tıklanınca **Düzeltici faaliyetler** görünür. Alt işlem seçildiğinde ilgili liste açılır. İnsan Kaynakları ve Dokümanlar kendi alt işlemlerini yerinde açar. Mavi vurgu etkin sayfayı, uygulama seçiciyi ve birincil işlemi belirtir. Onay merkezi, yetkili kullanıcıların işyeri yönetimi ve hesap menüsü alt bölümdedir. Ana sayfanın üst çubuğu oturumdaki kişiyi selamlar ve İstanbul tarihini gösterir. Sağdaki uygulama seçici ana modüllere geçiş sağlar. Mobilde aynı gezinme menü düğmesiyle açılır. [Menü ve yerleşim](src/shared/layout.tsx)

## Merkez ve Saha için yönetici provası

Yerel Docker pilotunda iki örnek personel ve bir uzman hesabıyla aşağıdaki senaryo doğrulandı. Görevlendirme bir personel kartı ve tarih aralığına bağlıdır. İşyeri yetkisi ise giriş yapan hesaba verilir. Yönetici bunları **İşyeri yönetimi** ekranında ayrı ayrı seçer.

1. **Merkez** seçiliyken Merkez Personeli, **Saha** seçiliyken Saha Personeli görevlendirildi. Sayfa yenilendikten sonra her işyerinin listesinde ilgili atama görüldü.
2. Pilot Uzman hesabına iki işyeri için İSG uzmanı yetkisi verildi. Uzman kendi oturumunda Saha bildirimini açtı.
3. Yönetici Saha erişimini kaldırdı. Uzmanın açık oturumundaki sonraki Saha kayıt isteği HTTP 404 döndürdü. Doğrudan bağlantı yeniden açıldığında sayfa “Bildirim bulunamadı” gösterdi. Merkez erişimi devam etti ve uzmanın değerlendirmesi kayda geçti.

## Yönetici portalının vardiya ekranı

Planlanan yönetici ekranında yetkili kişi işyerini ve personeli seçerek vardiyayı yayımlayacak. Hatırlatma süresini, SMS ve anlık bildirim kanallarını, giriş alanını ve otomatik kapanış kuralını görecek. Konumu doğrulanamayan girişleri ve süre düzeltme taleplerini aynı işyeri kapsamında inceleyecek. [Vardiya senaryosu ve kabul örnekleri](../../MIMARI.md#vardiya-otomasyonu)

## Kurum ve işyeri seçimi

Kurum seçimi tarayıcı sekmesinde saklanır. Birden fazla kurum üyeliği varsa kullanıcı başlıktan kurumunu değiştirir. İşyeri seçici, kapsamın fiziksel işyerine bağlı olduğu İSG, Kalite ve işyeri yönetimi ekranlarında görünür. Personel ve doküman ekranları seçili kurumun kendi erişim kurallarına göre çalışır.

Örneğin kullanıcı bir sekmede Merkez, diğerinde Saha İşletmesi için bildirim açabilir. Form seçili işyerinin adını gösterir ve bildirimi o işyerinin API yoluna gönderir. Kurum bilgisi de istekle iletilir. Sunucu her iki seçimi oturumdaki yetkilerle doğrular. Menüde bir seçeneğin görünmesi izin kararı için yeterli değildir. [İstemci istekleri](src/shared/api.ts) · [Sunucu tarafında kapsam denetimi](../api/README.md)

## Ekran, sözleşme ve sunucu verisi

| Sorumluluk | Koddaki yeri | Tasarım gerekçesi |
| --- | --- | --- |
| Sayfa adresi ve gezinme | React Router ve ortak yerleşim | Bildirim veya faaliyet numarası adres üzerinden yeniden açılabilir. Menü düzeni değişse de sürecin API adresi bağımsız kalır. |
| Sunucu verisini okuma | TanStack Query ve `useRead` | Sorgu anahtarı kurum ve istek yolunu içerir. İşyeri kimliği ilgili yolda yer aldığı için iki fabrikanın bildirim listeleri önbellekte ayrı tutulur. |
| İstek ve yanıt biçimi | Ortak TypeScript/Zod sözleşmeleri | Arayüz yanıtı kullanmadan önce beklediği alanları denetler. Kayıt üzerinde karar verme, erişim kontrolü ve durum geçişleri API’de yürütülür. |

[Uygulama rotaları](src/main.tsx) · [Sorgu ve mutasyon yardımcıları](src/shared/api.ts) · [İSG ve kalite sözleşmeleri](../../packages/contracts/src/operations.ts)

## Bildirimden kalite kapanışına

Kullanıcı bildirimi gönderirken form, açıklamayı ve işlem kimliğini sekmede kullanıcı, kurum ve işyerine özgü bir anahtarla saklar. Sunucu başarı yanıtı verdiğinde taslak temizlenir ve bildirim detayı açılır. Yanıt kaybolursa aynı verinin yeniden gönderilmesi sunucuda aynı kayda karşılık gelir.

İSG uzmanı değerlendirmeyi kaydettiğinde yetkili kullanıcı aynı ekrandan faaliyet açar. Kalite ekranında sorumlu kanıt girebilir. Bundan sonra bağımsız doğrulayıcı etkinlik sonucunu kaydeder. Kullanıcıya sunulan eylem hem kaydın durumuna hem rolüne bağlıdır. [Bildirim ve faaliyet ekranları](src/modules/operations/pages.tsx)

Arayüzü çalıştırmak için depo kökünde `npm ci` ve `npm run dev` kullanılır. Örnek alanda **Saha İşletmesi** seçilerek bildirim, değerlendirme ve doğrulama farklı hesaplarla denenebilir. [Demo hesaplarının işyeri rolleri ve başlatma komutları](../../README.md)
