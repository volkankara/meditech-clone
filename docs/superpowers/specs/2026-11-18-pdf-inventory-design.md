# Belge envanteri: JSON yerine PDF

## Amaç

Belge Merkezi'ndeki "Envanteri indir" düğmesi bugün teknik bir JSON dosyası indiriyor. Kullanıcı açıp okuyamıyor. Düğme bunun yerine okunabilir bir PDF tablo indirecek. JSON envanter tamamen kaldırılıyor (Sıla'nın kararı: seçenek B).

## Hedefler

- Tek tıkla `buray-belge-envanteri-YYYY-MM-DD.pdf` iner.
- Türkçe karakterler doğru görünür; PDF'teki metin seçilebilir ve aranabilir.
- Mevcut güvenlik aynen korunur: yalnız görülebilen belgeler, indirmeden önce ikinci yetki kontrolü, denetim kaydı, eşzamanlılık ve saatlik sınır, istemci iptalinde geçici dosya temizliği.

## Kapsam dışı

- JSON çıktısı, sürüm geçmişi listesi, dosya özetleri (hash), kimlikler (UUID). PDF bunları içermez.
- Filtreye göre envanter (yalnız ekrandaki filtreli liste) — yok; envanter yine kullanıcının görebildiği tüm belgelerdir.

## Yaklaşımlar

1. **Sunucuda, mevcut kütüphanelerle (seçilen).** `@napi-rs/canvas` (zaten bağımlılık) `PDFDocument` ile vektör PDF üretir; font `pdfjs-dist` içindeki Liberation Sans (zaten bağımlılık). Aynı uç nokta (`GET /api/dms/export`) ve aynı güvenlik akışı. Tabloyu kendimiz çizeriz; PDF kapanana kadar yerel bellekte tutulur.
2. Sunucuda, `pdfkit` ile: tablo/satır kaydırma daha kolay ama yeni bağımlılık. Seçilmedi.
3. Tarayıcıda yazdırma sayfası: tek tıkla dosya inmez, amaçla çelişir. Seçilmedi.

Deneme: Liberation Sans + `PDFDocument` ile "İŞĞÜÇÖ ışğüçö" yazıldı, `pdfjs-dist` ile geri okunduğunda birebir çıktı.

## Tasarım

**Sayfa:** A4 yatay. Her sayfanın üstünde başlık "Buray Belge Envanteri", altında "Oluşturulma: GG.AA.YYYY SS:DD (İstanbul) · Hazırlayan: <ad soyad> · Toplam N belge". Altta "Sayfa x / y".

**Tablo sütunları:** Sıra · Belge No · Başlık · Tür · Ortak Alan · Durum · Gizlilik · Belge Tarihi · Geçerlilik · Sürüm (güncel sürüm numarası, örn. "v3"). Durum ve gizlilik Türkçe etiketlerle (`server/access/catalog.ts`'teki mevcut etiketler). Tarihler GG.AA.YYYY.

**Belge yoksa:** tek sayfa, "Görüntüleyebileceğiniz belge bulunmuyor."

**Sunucu akışı:** `prepareDocumentManifest` yapısı korunur: görünür belgeler geçici tabloya alınır, toplam sayı önce sayılır (sayfa sayısı için), satırlar 25'lik partilerle okunup PDF'e çizilir, PDF bitince mevcut özel geçici dosyaya yazılır ve oradan gönderilir. İkinci yetki kontrolü (`validateVisibility`) ve özet karşılaştırması değişmez. `Content-Type: application/pdf`. Denetim kaydı adı "Belge envanteri PDF".

**Arayüz:** düğme metni aynı kalır; açıklama (title) "Belge listesini PDF olarak indirir" olur.

## Benim kararlarım (düzeltilebilir)

- **Satır yüksekliği sabit**, uzun hücreler tek satırda "…" ile kısaltılır. Sebep: sayfa sayısı önceden bilinir ("Sayfa x / y") ve tablo düzenli kalır. Tam başlık sistemde görülebilir.
- **Sıralama kayıt sırasıyla** (mevcut sorgu sırası, en eski önce). Sebep: büyük envanterde hızlı ve tutarlı sayfalama için mevcut indeks bunu destekliyor.
- **Hazırlayan adı** başlıkta yer alır; basılı envanterde kimin aldığı belli olsun diye.
- Belge başına 128 KB satır sınırı (JSON'a özgü) kaldırılır; PDF hücreleri zaten kısaltılıyor. Toplam dosya boyutu sınırı (512 MB) ve disk kontrolü kalır.
- Yetki özeti, sürüm geçmişi izni değişikliğini de saymaya devam eder (daha temkinli; mevcut davranış).

## Testler

- Yeni birim test: PDF çizici — Türkçe metin geri okunur, uzun başlık kısaltılır, satır sayısına göre doğru sayfa sayısı, boş envanter sayfası.
- Güncellenecek: `document-lifecycle`, `document-manifest`, `document-review-regressions`, `document-search` (50k belge: süre < 60 sn ve bellek bütçeleri aynen korunur; JSON'a özgü boyut eşiği PDF'e göre güncellenir), `tests/fixtures/document-manifest-child.ts`, e2e `documents.spec.ts` (dosya adı `.pdf`, içinde belge başlığı geçer).
- Belgeler: `docs/document-management.md` içindeki "JSON envanter" geçen yerler.

## Uygulayıcıya kalan

Sütun genişlikleri, yazı boyutları ve renkler; Liberation Sans yolunun `require.resolve` ile bulunması.
