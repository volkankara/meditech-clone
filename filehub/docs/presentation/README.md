# FileHub belge yönetimi sunumu

## İK ve demiryolu Teknik Ofis anlatımı

Güncel sunum: [FileHub Belge Yönetimi, İK ve Teknik Ofis](../../artifacts/presentations/FileHub-Belge-Yonetimi-IK-ve-Teknik-Ofis-v4.pptx).

Bu sürüm yönetim ve departman kullanıcıları için 32 slayt içerir. Yaklaşık 25–30 dakikalık anlatımın tamamlayıcı açıklamaları PowerPoint konuşmacı notlarındadır. İK eğitim katılım belgesi ve demiryolu hat kontrol raporu, bütün süreci basit örneklerle açıklar. Önceki sunum ayrı dosya olarak korunur.

| Slaytlar | Konu |
|---|---|
| 1–5 | Günlük ihtiyaç, mevcut FileHub, ortak mimari ve belgenin nereden geldiği |
| 6–10 | Merkez, arama, yeni yükleme, tür kataloğu ve dinamik alanlar |
| 11–15 | Kabul, yönlendirme, belgeye özel görünüm ve alan erişimi ayrımı |
| 16–23 | Kodlar, ilişkiler, iş akışı, iade, sürümler, geçmiş ve bildirimler |
| 24–26 | Dosya depolaması, kurtarma, arşiv ve saklama sınırları |
| 27–32 | İK ve Teknik Ofis yaşam döngüleri, kısa kullanım örnekleri ve değerlendirme |

Erişim anlatımı şu ayrımları korur:

- Belgeye özel izin veya uygun rol kapsamı, özel kabul alanının bütün üyelik haklarını açmaz. Belge odaklı görünüm yalnız yetkili kayıtları gösterir. Yükleme, yönlendirme ve kural yönetimi ayrıca yetki gerektirir.
- Atama tek başına izin değildir. Kullanıcının uygun belge rolü, kapsamı ve gizlilik yetkisi de gerekir.
- Şirkete açık alan yalnız onaylı belge yayın filtresi değildir. Genel/Birim içi seviyesindeki taslaklar mevcut yetki kapsamında görünebilir. İK ve hassas kabul çalışma alanları özel tutulur.
- Nihai onay ilgili sürümü sabitler, belgeyi kendiliğinden bütün çalışanlara açmaz.
- Bu sürüm fiziksel belge imhası yapmaz. AI ve Gmail ayrı, varsayılan kapalı seçeneklerdir. Canlıya geçiş ayrı yayın kabulüne bağlıdır.

Yeni kaynak `build-ik-teknik-deck.mjs` dosyasıdır. Aşağıdaki yeniden üretim adımları aynı şekilde geçerlidir. Yeni builder için `FILEHUB_PRESENTATION_BUILD` özel build dizinini, `FILEHUB_PRESENTATION_SCREENS` isteğe bağlı olarak özel ekran görüntüsü dizinini seçer. Varsayılan görseller `../user-guide/assets/` dizinindeki kullanıcı kılavuzu ile ortaktır. Önceki builder ve ekranlar önceki sunuma aittir.

## Önceki sunum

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
