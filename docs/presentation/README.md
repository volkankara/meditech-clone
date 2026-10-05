# FileHub belge yönetimi sunumu

Bu sunum yönetim ve departman kullanıcıları için Belge Merkezi, Belge Kabul ve FileHub ortak belge yaşam döngüsünü anlatır. 24 slayt, konuşmacı notları ve ekran üzerinden anlatımla yaklaşık 20–25 dakikalık kullanım içindir.

Teslim dosyası: [FileHub Belge Merkezi ve Kabul](../../artifacts/presentations/FileHub-Belge-Merkezi-ve-Kabul.pptx). Ayrıntılı anlatım PowerPoint konuşmacı notlarındadır. Metinler, tablolar ve süreç şemaları düzenlenebilir. Gerçek uygulama ekranları yalnız sentetik yerel kayıtlar içerir.

## Anlatım akışı

| Slaytlar | Konu | Önerilen süre |
|---|---|---|
| 1–4 | İhtiyaç, mevcut FileHub ve ortak belge mimarisi | 3–4 dakika |
| 5–9 | Belge Merkezi, yükleme, Belge Kabul ve sınıflandırma | 4–5 dakika |
| 10–14 | Kodlar, ilişkiler, sürümler ve dinamik alanlar | 4–5 dakika |
| 15–20 | Roller, erişim, geçmiş, entegrasyon ve saklama | 5–6 dakika |
| 21–24 | Uçtan uca senaryo, yayın profili ve sonuç | 4–5 dakika |

Sözleşme örneği kurumsal kod ve yaşam döngüsünü anlatır. Ekran örneklerinde kalite prosedürü ve tedarikçi değerlendirmesi kullanılır. Bunlar aynı ortak belge modelinin farklı türleridir.

## Ekran örneklerinin kapsamı

- Belge Merkezi: normal kullanıcının yetkili olduğu, işlenmiş sentetik belgeler.
- Yükleme: seçilmiş türün üç doldurulmuş dinamik alanı; form henüz gönderilmedi.
- Belge Kabul: kullanıcı kontrolü gereken tek kayıt; tür ve hedef seçildi, yönlendirme henüz uygulanmadı.
- Sürümler: farklı kullanıcının onayladığı sürüm 1 ve bilgi güncellemesiyle açılmış taslak sürüm 2.
- Etkinlik: aynı kaydın son işlem geçmişinden gerçek ekran kesiti.

AI ve Gmail yerel gösterimde kapalıdır. TXT ekranları PDF/OCR performans kanıtı değildir. Manuel örnek kayıt numarası, kurum için zorunlu kod formatı oluşturmaz.

## Yayın sınırı

Yerel birleşik kapıda 164 unit, 61 entegrasyon ve 33 farklı işlevsel tarayıcı senaryosu geçti. Gerçek Nextcloud/ClamAV sentetik servis ve kurtarma kabulü de tamamlandı. Fiziksel belge imhası bu sürümün kapsamı dışındadır.

Canlı ERP/proxy/PM2 ve bakım/migration/rollback kabulü ayrı kalır. Canlı veri kopyası alınmadı ve alınmayacak. Tam sunucu imajından restore tatbikatı kullanıcı kararıyla kapsam dışıdır. Bağımlılık açığı giderilmiş sayılmaz; koşullu risk kabulü en geç 20 Ekim 2026 00:00 Europe/Istanbul tarihinde biter. 20 GiB toplam arşiv servis bütçesi yayın planına kaydedildi, canlı ayarlar değiştirilmedi. Ayrıntı: [audit](../dms-production-readiness-audit.md).

## Kaynak ve yeniden üretim

`build-deck.mjs`, `assets/` içindeki beş PNG ve orijinal `public/buray-logo.svg` sunumun kaynaklarıdır. Builder `@oai/artifact-tool` kullanır. Uygulamanın runtime veya npm bağımlılıklarını değiştirmez.

Codex workspace dependency bilgileriyle artifact Node, Python, runtime node_modules ve Presentations skill dizinlerini çözümleyin. Repo kökünden `.local/presentation-build/` oluşturun, bu dizinin `node_modules` bağlantısını artifact runtime node_modules'a bağlayın ve builder'ı bu özel dizine kopyalayın. Ardından şu environment değerleriyle artifact Node üzerinden çalıştırın:

- `FILEHUB_PRESENTATION_SKILL_DIR`: Presentations skill dizini.
- `FILEHUB_PRESENTATION_PYTHON`: workspace artifact Python executable.
- `RUNTIME_NODE_MODULES`: workspace artifact node_modules dizini.
- `FILEHUB_PRESENTATION_SCREENS`: repo içindeki `docs/presentation/assets` için mutlak yol.
- `FILEHUB_PRESENTATION_OUTPUT`: yeni ve henüz var olmayan PPTX dosyasının mutlak yolu.

Finalizer mevcut teslim dosyasını üzerine yazmaz. Her yeniden üretimde yeni çıktı adı seçin. Özel build dizinindeki render/validation dosyaları teslim dosyası değildir. Bütün son slaytları görsel olarak kontrol edin. Bu kontrol native PowerPoint ortamında çalışma garantisi değildir; sunum öncesinde kullanılacak bilgisayarda dosyayı açın ve konuşmacı notları görünümünü kontrol edin.
