# Sistem Tanımları ve belge okuma akışları

Bir belgenin hangi sırayla okunacağını kurum yöneticisi veya yetkilendirdiği kişi tasarlar. Örneğin önce İnsan Kaynakları adına bir kişi, sonra Genel Müdür adına bir kişi **Okudum** diyebilir. FileHub her adımda kimden, ne zaman teyit alındığını saklar. Belge onayı, e-imza ve erişim izinleri mevcut kurallarına göre çalışmaya devam eder.

[Tasarım ekranı](kullanici-kabulu/is-akislari/tasarim.png) · [FileHub’da belgeye atanan sıra](kullanici-kabulu/is-akislari/belge-atamasi.png) · [Telefonda belge akışı](kullanici-kabulu/is-akislari/mobil.png) · [12 yerel kabul senaryosunun sonucu](kullanici-kabulu/is-akislari/sonuc.json)

## Yerelde deneyin

1. Birleşik demoyu `npm run demo` ile başlatın. [İş Akışları](http://127.0.0.1:4360/sistem-tanimlari/is-akislari) ekranı portalın **Sistem Tanımları** menüsündedir. Yönetici hesabıyla **Tasarım yetkileri** bölümünden bir kurum üyesine yetki verin. O kişi tekrar girdiğinde tasarım ekranını açabilir. Yetkiyi aynı bölümden geri alabilirsiniz.
2. Yetkili kullanıcı **Yeni şablon** düğmesine basıp bir ad girer. **Organizasyon** listesinden İK kartını şemaya, sonra Genel Müdür kartını onun altına sürükler. İK kartının alt bağlantı noktasını Genel Müdür kartının üst bağlantı noktasına bırakır. Klavyeyle de kartı, ardından ilk kartın çıkışını ve sonraki kartın girişini seçebilir. **Sırayı dene** işlem sırasını kayıtlara dokunmadan gösterir.
3. **Taslağı kaydet** ile ara verin veya **Yayımla** ile şablonu kullanıma açın. Yerel demo, **Sıralı okuma teyidi** şablonunu İK ve Genel Müdür adımlarıyla hazır getirir. Kendi kurumunuzda Genel Müdür gibi bir rolün üyelerini yönetici **Özel roller** bölümünden seçer.
4. [FileHub Belge Merkezi](http://127.0.0.1:4360/filehub/belgeler) içinde bir belgeyi açın. **Okuma akışı** sekmesinde yayımlanmış bir şablon seçip **Akışı belgeye ata** düğmesine basın. Belgeyi görebilen ve atama yetkisi bulunan bir hesap gerekir. Bir adım için uygun okuyucu yoksa hiçbir atama oluşturulmaz.
5. İK hesabıyla belgede **Okudum** düğmesine basın. Genel Müdür hesabı aynı belgeyi açtığında veya **Yenile** dediğinde ikinci adımı tamamlayabilir. Yerel örnekte İK üyesi Ece Arslan, Genel Müdür rolündeki kişi Deniz Aydın’dır. Normal çalışanda düğme yalnızca sıra üyesi olduğu bir role geldiğinde görünür.

## Kurallar ve kayıtlar

| Durum | Davranış |
| --- | --- |
| Kimler kart olabilir? | Kurumun departmanları, etkin çalışan unvanları, portal rolleri, yönetici tanımlı özel roller ve eşlenmiş ERP departmanları. Her kart güncel üye sayısını gösterir. |
| Bir rolde birden fazla kişi var | Belgeye erişebilen güncel üyelerden birinin teyidi o adımı tamamlar. Aynı anda gelen işlem ikinci bir teyit oluşturmaz. |
| Taslak veya geçersiz sıra | Taslakta bağlantısız kartlar bulunabilir. Yayımlama için 1–64 kart tek bir sırada bağlanmalıdır. Döngü, kendine bağlantı ve çatallanmalar kabul edilmez. |
| Yetki veya üyelik sonradan değişir | Tasarım yetkisi belgeyi görme, atama veya başkası adına okuma yetkisi vermez. Teyit sırasında güncel üyelik ve belge erişimi yeniden kontrol edilir. Uygun okuyucu kalmazsa yönetici rol üyeliğini düzeltebilir veya belge sorumlusu atamayı gerekçeyle iptal edebilir. |
| Şablon değişir veya arşivlenir | Her yayın ayrı sürümdür. Belgeye atama sırasında adlar ve sıra saklanır. Arşivleme yeni atamaları kapatır. Mevcut atamalar ve geçmiş teyitler korunur. |
| Belge sürümü değişir | Eski sürümün ataması ve teyitleri geçmiş iznine sahip kullanıcılarca okunabilir. Yeni belge sürümü için ayrı atama gerekir. |
| İptal, tekrar veya çakışma | Bir belge sürümünde aynı anda bir geçerli atama bulunabilir. İptal gerekçesi geçmişte saklanır. İptalden sonra yeniden atama yapılabilir. İki tasarımcı aynı şablonu düzenlerse eski revizyondan gelen kayıt reddedilir. |

## ERP departman dizini

Portal API ortamında `FLOW_ERP_API_URL`, `FLOW_ERP_READ_TOKEN`, `FLOW_ERP_TENANT_ID` ve `FLOW_ERP_ORGANIZATION_ID` birlikte tanımlanır. İlk değer ERP’nin `/api` taban adresi, son değer portal kurumunun sayısal kimliğidir. Üretimde HTTPS ve yalnız okuma izni olan bir servis hesabı kullanın. Erişim belirtecini gizli değer deposunda tutun.

Yönetici **ERP departmanları → ERP’den güncelle** ile hesabın kurumunu `GET /iam/me` üzerinden doğrulatır. Dizin `GET /organizations?type=department&isActive=true` üzerinden okunur. Departmanlar kalıcı ERP kimlikleriyle izlenir. Her birini portalda karşılık gelen departmanla açıkça eşleyin. Aynı ada sahip birimlere otomatik üyelik verilmez. Başarılı senkronizasyonda artık dönmeyen birimler pasife alınır. Kesinti veya geçersiz kuruma ait yanıt son başarılı eşlemeyi korur. ERP bağlantısı kurulmadan da yerel dizin ve özel roller kullanılabilir.

## Veri sahipliği ve kabul testi

Portal, şablonları, yayımlanmış sürümleri, kart sırasını, kurum rollerini, ERP eşlemelerini ve tasarım değişikliklerinin günlüğünü kendi PostgreSQL veritabanında tutar. FileHub, belge sürümüne bağlı atamaları ve kişi bazındaki teyitleri kendi PostgreSQL veritabanında saklar. İki uygulama kimliği doğrulanmış, salt okunur bir iç API üzerinden haberleşir. Bu özellik için ayrı bir servis gerekmez. Yerel demo Node ve PostgreSQL süreçlerini doğrudan başlatır. Docker ile kurulumda portalın ERP değişkenleri kökteki Compose dosyasından verilebilir. Portal akış dizini geçici olarak yanıt vermezse FileHub kayıtlı geçmişi gösterir ve yeni işlem kabul etmez.

Temel kontroller için depo kökünde `npm test` çalıştırın. Gerçek tarayıcı kabulü için örnek verileriyle **ayrı bir yerel profil** açın. PowerShell’de örneğin `$env:MEDITECH_DEMO_PROFILE='akis-kabul'` belirleyip `npm run demo` çalıştırın. Aynı profil ve portlarla ikinci terminalde `npm run demo:check:flows` komutunu verin. İkinci bir demo eşzamanlı çalışıyorsa iki terminalde de `DEMO_PORTAL_PORT`, `DEMO_FILEHUB_PORT`, `DEMO_API_PORT`, `DEMO_PORTAL_PG_PORT` ve `DEMO_STORAGE_PORT` için boş portlar seçin. Senaryo raporu ve ekran görüntüleri profilin `.local/birlesik-demo-<profil>/akis-kabulu/` klasörüne yazılır. Test belgeleri ve roller yalnız seçili test ortamında oluşturulur.

ERP eşleme ve kesinti senaryosunu da tekrarlamak için [kabul iş akışındaki](../.github/workflows/birlesik-kabul.yml) yerel ERP değişkenlerini aynı değerlerle iki terminalde de ayarlayın. Test bu modda yalnızca kendi açtığı yerel HTTP servisini kullanır. Canlı ERP’ye erişim bilgisi gerekmez.
