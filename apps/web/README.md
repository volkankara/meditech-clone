# Portal arayüzü

React arayüzünde üst menü kullanıcının çalıştığı alanı, ikinci satır o alanda yapabileceği işleri gösterir. Böylece Kalite’ye yeni bir işlev eklendiğinde ana menüye yeni bir başlık eklemek gerekmez. Masaüstünde **Çalışma Alanım · İSG · Kalite · İnsan Kaynakları · Dokümanlar** görünür. Mobil menü aynı grup tanımlarını kullanır. [Menü ve yerleşim](src/shared/layout.tsx)

## Kurum ve işyeri seçimi

Kurum seçimi tarayıcı sekmesinde saklanır. Birden fazla kurum üyeliği varsa kullanıcı başlıktan kurumunu değiştirir. İşyeri seçici, kapsamın fiziksel işyerine bağlı olduğu İSG, Kalite ve işyeri yönetimi ekranlarında görünür. Personel ve doküman ekranları seçili kurumun kendi erişim kurallarına göre çalışır.

Örneğin kullanıcı bir sekmede Merkez, diğerinde Saha İşletmesi için bildirim açabilir. Form seçili işyerinin adını gösterir ve bildirimi o işyerinin API yoluna gönderir. Kurum bilgisi de istekle iletilir. Sunucu her iki seçimi oturumdaki yetkilerle doğrular. Menüde bir seçeneğin görünmesi izin kararı için yeterli değildir. [İstemci istekleri](src/shared/api.ts) · [Sunucu tarafında kapsam denetimi](../api/README.md)

## Ekran, sözleşme ve sunucu verisi

| Sorumluluk | Koddaki yeri | Tasarım gerekçesi |
| --- | --- | --- |
| Sayfa adresi ve gezinme | React Router ve ortak yerleşim | Bildirim veya faaliyet numarası adres üzerinden yeniden açılabilir. Üst menü düzeni değişse de sürecin API adresi bağımsız kalır. |
| Sunucu verisini okuma | TanStack Query ve `useRead` | Sorgu anahtarı kurum ve istek yolunu içerir. İşyeri kimliği ilgili yolda yer aldığı için iki fabrikanın bildirim listeleri önbellekte ayrı tutulur. |
| İstek ve yanıt biçimi | Ortak TypeScript/Zod sözleşmeleri | Arayüz yanıtı kullanmadan önce beklediği alanları denetler. Kayıt üzerinde karar verme, erişim kontrolü ve durum geçişleri API’de yürütülür. |

[Uygulama rotaları](src/main.tsx) · [Sorgu ve mutasyon yardımcıları](src/shared/api.ts) · [İSG ve kalite sözleşmeleri](../../packages/contracts/src/operations.ts)

## Bildirimden kalite kapanışına

Kullanıcı bildirimi gönderirken form, açıklamayı ve işlem kimliğini sekmede kullanıcı, kurum ve işyerine özgü bir anahtarla saklar. Sunucu başarı yanıtı verdiğinde taslak temizlenir ve bildirim detayı açılır. Yanıt kaybolursa aynı verinin yeniden gönderilmesi sunucuda aynı kayda karşılık gelir.

İSG uzmanı değerlendirmeyi kaydettiğinde yetkili kullanıcı aynı ekrandan faaliyet açar. Kalite ekranında sorumlu kanıt girebilir. Bundan sonra bağımsız doğrulayıcı etkinlik sonucunu kaydeder. Kullanıcıya sunulan eylem hem kaydın durumuna hem rolüne bağlıdır. [Bildirim ve faaliyet ekranları](src/modules/operations/pages.tsx)

Arayüzü çalıştırmak için depo kökünde `npm ci` ve `npm run dev` kullanılır. Örnek alanda **Saha İşletmesi** seçilerek bildirim, değerlendirme ve doğrulama farklı hesaplarla denenebilir. [Demo hesaplarının işyeri rolleri ve başlatma komutları](../../README.md)
