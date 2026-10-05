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
