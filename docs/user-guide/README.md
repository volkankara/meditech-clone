# FileHub tüm sistem kullanım kılavuzu

Çalışanlar, ortak alan sahipleri ve sistem yöneticileri için doğal Türkçe ile hazırlanmış ayrıntılı kullanım kılavuzudur. Giriş, dosya ve alan işlemleri, Belge Merkezi, Belge Kabul, yetkilendirme, onay, sürüm ve revizyon yönetimi, saklama, yönetim ayarları ve sorun çözme adımlarını kapsar. Örnekler İnsan Kaynakları ve demiryolu Teknik Ofis süreçlerinden seçilmiştir.

## Kaynak ve çıktı

- Kaynak: `docs/user-guide/build-guide.py`
- Çıktı: `artifacts/documents/FileHub-Tum-Sistem-Kullanim-Kilavuzu.docx`
- Ekranlar: `docs/user-guide/assets/`

Ekranlar yerel uygulamada hassas olmayan sentetik kullanıcı ve belge kayıtlarıyla alınmıştır. Gerçek çalışan evrakı veya canlı kullanıcı verisi içermez. Ekranların yetki kapsamı ve düğme adları değişirse metin ve görseller birlikte güncellenmelidir.

## Yeniden üretim ve kontrol

Codex çalışma alanı bağımlılıkları içindeki Python ve `python-docx` kullanılır. Uygulamanın runtime bağımlılıklarına yeni paket eklenmez. `PYTHON` ve `DOCX_SKILL` aşağıdaki komutlarda, çalışma alanı bağımlılık aracının döndürdüğü bundled Python ve Documents skill yollarını temsil eder.

```sh
"$PYTHON" docs/user-guide/build-guide.py
"$PYTHON" "$DOCX_SKILL/render_docx.py" artifacts/documents/FileHub-Tum-Sistem-Kullanim-Kilavuzu.docx --output_dir .local/qa/user-guide-reviewed --emit_pdf
"$PYTHON" "$DOCX_SKILL/scripts/a11y_audit.py" artifacts/documents/FileHub-Tum-Sistem-Kullanim-Kilavuzu.docx --out_json .local/qa/user-guide-a11y-final.json
```

Renderer yalnız bundled LibreOffice kullanmalıdır; kullanıcının masaüstü LibreOffice kurulumunu kullanmayın. DOCX değiştirildikten sonra tekrar render alın ve **bütün sayfa PNG'lerini yüzde 100 ölçekte** inceleyin. Başlık, tablo, ekran, kenar boşlukları, sayfa sonları, Türkçe karakterler ve alt bilgilerin kesilmediğini doğrulayın. İçindekilerdeki bölüm bağlantıları ile bölüm sonlarındaki dönüş bağlantıları da kontrol edilmelidir.

PDF ve PNG dosyaları yalnız iç kalite kontrol içindir; istenen son teslim DOCX'tir. Bu doğrulama bundled LibreOffice renderine dayanır. Yerel Microsoft Word'de görünüm ve tıklanabilir bağlantı doğrulaması ayrı bir kontrol olup otomatik render kontrolünün yapıldığı gerekçesiyle tamamlanmış sayılmaz.

## Ayrıntılı eğitim ve başvuru dokümanı

6 Ekim 2026 tarihli genişletilmiş eğitim dokümanı, yukarıdaki kısa kılavuzdan ayrı bir çıktıdır. Önceki kılavuz ve sunumlar korunmuştur. Bu çalışmanın teslimleri hem düzenlenebilir DOCX hem de dağıtıma hazır PDF'dir:

- `artifacts/documents/FileHub-Egitim-ve-Kullanim-Dokumani.docx`
- `artifacts/documents/FileHub-Egitim-ve-Kullanim-Dokumani.pdf`

Doküman 14 bölümde 39 ekran işlemini, 21 formu, 44 görsel yerleşimini, 8 uçtan uca senaryoyu ve 3 sayfalık hızlı başlangıcı kapsar. Görsel yerleşimlerinde 39 farklı gerçek uygulama ekranı ve 4 süreç şeması kullanılır; bir ekran alan açıklamalarında tekrar gösterilir. Örnekler İK ve demiryolu Teknik Ofisi içindir. Zorunlu/isteğe bağlı alanlar, örnek girişler, bağımlı seçimler, sonuç kontrolleri, rol farklılıkları, 28 sorun çözümü, 24 sık soru ve 46 sözlük maddesi birlikte açıklanır.

Kaynaklar:

- `build-training.py`: korunan referans DOCX tasarımıyla belgeyi üretir.
- `training_screens.py`, `training_forms.py`, `training_reference.py`: ekran, alan ve eğitim metinleri.
- `capture-training.mjs`: ayrı yerel eğitim ortamında sentetik kayıtları hazırlar ve numaralı ekranları alır.
- `build-training-diagrams.py`: sade süreç şemalarını üretir.
- `assets/training/`: ekranlar, şemalar ve ekran envanteri.
- `validate-training.py`: DOCX/PDF yapısını ve bağlantı hedeflerini denetler; görsel incelemenin yerine geçmez.
- `training-validation.json`: teslim edilen sürümün doğrulama sonuçları.

### Güvenli ekran üretimi

Ekranlar uygulamanın `3c1ffeb` revizyonundan ayrı bir yerel çalışma kopyasında alınmıştır. Eğitim portları: web 3045, API 4145, PostgreSQL 5445, Nextcloud taklidi 8145. Ana yerel uygulama ve canlı veriler kullanılmaz. Ekran betiği yalnız `localhost:3045` adresini kabul eder; başka bir adrese yönlendirmeyin. Betik sentetik veriyi değiştirir, bu nedenle mevcut kullanıcı veritabanında çalıştırmayın.

Yeni eğitim ortamında önce yerel stack ve sentetik yönetici hazırlanmalıdır. İK, Teknik Ofis ve Belge Kabul alanlarının eğitim yöneticisine ait olması veya gereken alan üyeliklerinin verilmesi gerekir; sistem yöneticiliği tek başına alan sahipliği değildir. İlk çekimde bu fixture yalnız ayrı eğitim veritabanında hazırlanmıştır. Betiğin içindeki örnek giriş bilgileri yalnız bu sentetik ortam içindir; gerçek parola değildir. `FILEHUB_ARTIFACT_PACKAGES`, bağımlılık aracının döndürdüğü bundled Node paket dizinidir. Uygulamayı kendi desteklenen Node runtime'ıyla, ekran betiğini bundled Node ile çalıştırın.

```sh
FILEHUB_ARTIFACT_PACKAGES="$BUNDLED_NODE_PACKAGES" "$BUNDLED_NODE" docs/user-guide/capture-training.mjs
PYTHONDONTWRITEBYTECODE=1 "$PYTHON" docs/user-guide/build-training-diagrams.py
PYTHONDONTWRITEBYTECODE=1 "$PYTHON" docs/user-guide/build-training.py
"$PYTHON" "$DOCX_SKILL/render_docx.py" artifacts/documents/FileHub-Egitim-ve-Kullanim-Dokumani.docx --output_dir .local/qa/training-complete --emit_pdf
"$PYTHON" "$DOCX_SKILL/scripts/a11y_audit.py" artifacts/documents/FileHub-Egitim-ve-Kullanim-Dokumani.docx --out_json .local/qa/training-a11y-final.json
PYTHONDONTWRITEBYTECODE=1 "$PYTHON" docs/user-guide/validate-training.py --pdf .local/qa/training-complete/FileHub-Egitim-ve-Kullanim-Dokumani.pdf
```

Tek bir ekranı tekrar almak için `FILEHUB_TRAINING_SCREEN` değişkenine dosya adını `.png` olmadan verin. Paket/font/renderer yollarını bağımlılık aracından çözün; sistem Python/Node veya masaüstü LibreOffice kullanmayın. `render-training-with-pdf.py`, `FILEHUB_DOCX_SKILL` yoluyla aynı resmi renderer'a geçiş yapan isteğe bağlı yardımcıdır.

Son DOCX değişikliğinden sonra tüm sayfaları yeniden render edin ve her sayfayı görsel olarak inceleyin. Sayfa görüntüsü birebir hash eşleşen önceki inceleme ile aynıysa önceki görsel kontrol kullanılabilir; değişen her sayfa yeniden açılmalıdır. PDF'deki iç bağlantı hedefleri ayrıca denetlenir. Referans font, stil, numaralandırma, tema ve sayfa boyutları korunmuştur. Sonuçlar bundled LibreOffice renderine dayanır; yerel Microsoft Word uygulamasındaki görünüm/tıklama ayrıca doğrulanmış değildir. Eğitim verileri, belge türleri, kodlar ve saklama süreleri kurum politikası olarak sunulmaz. Bu çalışma uygulama koduna, canlıya veya ana yerel veriye değişiklik yapmaz.
