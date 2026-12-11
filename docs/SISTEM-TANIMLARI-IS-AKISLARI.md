# Sistem Tanımları ve departmanlar arası belge onayı

Bir belgenin hangi sırayla görüntüleneceğini, düzenleneceğini ve onaylanacağını kurum yöneticisi veya yetkilendirdiği kişi tasarlar. Yerel örnekte İK belgeyi görüntüleyip onaylar. Ardından Operasyon belgeyi düzenler, yeni sürümü kaydeder ve onaylar. FileHub her kararda kişiyi, zamanı ve karar verilen belge sürümünü kaydeder. Belgenin resmî yayını ve e-imza ayrı süreçlerdir.

[Bir karttan iki kişiye bağlantı](kullanici-kabulu/is-akislari/coklu-baglanti.png) · [Belgede şablonsuz kişi seçimi](kullanici-kabulu/is-akislari/coklu-dogrudan-atama.png) · [Departman kartları ve izinleri](kullanici-kabulu/is-akislari/departman-onay-tasarimi.png) · [Telefonda düzenleme sonrası onay](kullanici-kabulu/is-akislari/departman-sirasi.png) · [Yerel kabul sonuçları](kullanici-kabulu/is-akislari/sonuc.json)

## Yerelde deneyin

1. Birleşik demoyu `npm run demo` ile başlatın. [İş Akışları](http://127.0.0.1:4360/sistem-tanimlari/is-akislari) ekranı portalın **Sistem Tanımları** menüsündedir. Yönetici hesabıyla **Tasarım yetkileri** bölümünden bir kurum üyesine yetki verin. O kişi tekrar girdiğinde tasarım ekranını açabilir. Yetkiyi aynı bölümden geri alabilirsiniz.
2. Yetkili kullanıcı **Yeni şablon** düğmesine basıp bir ad girer. **Organizasyon** listesinden İK kartını şemaya, sonra Genel Müdür kartını onun altına sürükler. İK kartının alt bağlantı noktasını Genel Müdür kartının üst bağlantı noktasına bırakır. Klavyeyle de kartı, ardından ilk kartın çıkışını ve sonraki kartın girişini seçebilir. **Sırayı dene** işlem sırasını kayıtlara dokunmadan gösterir.
3. **Taslağı kaydet** ile ara verin veya **Yayımla** ile şablonu kullanıma açın. Yerel demo, **Sıralı okuma teyidi** şablonunu İK ve Genel Müdür adımlarıyla hazır getirir. Kendi kurumunuzda Genel Müdür gibi bir rolün üyelerini yönetici **Özel roller** bölümünden seçer.
4. [FileHub Belge Merkezi](http://127.0.0.1:4360/filehub/belgeler) içinde bir belgeyi açın. **Belge iş akışı** sekmesinde yayımlanmış bir şablon seçip **Akışı belgeye ata** düğmesine basın. Belgeyi görebilen ve atama yetkisi bulunan bir hesap gerekir. Bir adım için uygun okuyucu yoksa hiçbir atama oluşturulmaz.
5. İK hesabıyla belgede **Okudum** düğmesine basın. Genel Müdür hesabı aynı belgeyi açtığında veya **Yenile** dediğinde ikinci adımı tamamlayabilir. Yerel örnekte İK üyesi Ece Arslan, Genel Müdür rolündeki kişi Deniz Aydın’dır. Normal çalışanda düğme yalnızca sıra üyesi olduğu bir role geldiğinde görünür.

## Kurallar ve kayıtlar

### Aynı belgeyi birden fazla kişiye atayın

**Sistem Tanımları → İş Akışları** içinde **İki kişiye paralel onay** şablonunu açarak örneği inceleyebilirsiniz. Kendi şablonunuzda başlangıç kartını seçin, **Çoklu atama** düğmesine basın, listeden kişileri işaretleyin ve **alıcıyı ekle** düğmesine basın. Her kişi için ayrı kart ve bağlantı oluşur. Var olan kartları birleştirmek için aynı çıkıştan her alıcının girişine birer bağlantı çizin. İki kişinin de Genel Müdür’den önce onay vermesi gerekiyorsa ikisinin çıkışını da Genel Müdür’ün girişine bağlayın. **Sırayı dene** ile kararları farklı sıralarda deneyebilirsiniz.

**FileHub → Belge Merkezi** içinde belgeyi açıp **Çoklu onay ata** düğmesine basın. Aynı form **Belge iş akışı → Kişilere doğrudan ata** altında da bulunur. Kişileri adla arayıp işaretleyin. Her kişiye ayrı ayrı **Okuma teyidi**, **Görüntüle ve onayla** veya **Düzenle ve onayla** verebilirsiniz. Örneğin iki kişi seçtiğinizde **2 kişiye ata** her ikisinin görevini birlikte açar. Şablon gerekmez.

Bir kişi karar verdiğinde yalnız kendi kartı tamamlanır. Ortak bir sonraki kart tüm öncüllerini bekler. Ret veya yetkili iptali açık kolları birlikte kapatır. Her karar o anki belge sürümünde saklanır. Bir kişi birden fazla rolüyle eşzamanlı görev aldıysa **Karar verilecek kart** alanından seçim yapar. Kişi kartı bireysel karar içindir. Bir rol kartını ise o rolün etkin üyelerinden biri tamamlayabilir.

Bir doğrudan atamada en fazla 64 kişi seçebilirsiniz. Atama için belgeyi atama yetkisi gerekir. Geçici görüntüleme veya düzenleme verebilmek için ayrıca belge erişimini yönetebilmelisiniz. Düzenleme verecekseniz belgeyi kendiniz de düzenleyebilmelisiniz. Okuma teyidi, kendi başına dosyayı görme izni vermez. Bir alıcı geçersizse toplu atamanın tamamı geri çevrilir.

### A departmanı görüntülesin, B departmanı düzenlesin

1. [İş Akışları](http://127.0.0.1:4360/sistem-tanimlari/is-akislari) ekranında iki departman kartı ekleyip A’nın çıkışını B’nin girişine bağlayın. A’yı seçip **Seçili kartın işlemi** alanında **Görüntüle ve onayla**, B’de **Düzenle ve onayla** seçin. Her kart bağımsızdır. B yalnız görüntüleyecekse B’ye de ilk seçeneği verin. Yerel demoda **Departmanlar arası belge onayı** şablonu hazırdır.
2. Şablonu yayımlayın. [FileHub Belge Merkezi](http://127.0.0.1:4360/filehub/belgeler) içinde yerel örnek **Vardiya kontrol formu** belgesini açın. **Belge iş akışı** sekmesinde **Departmanlar arası belge onayı** şablonunu seçip **Akışı belgeye ata** düğmesine basın. Geçici erişim verebilmek için belge üzerinde hem atama hem erişim yönetimi yetkisi gerekir. Bir düzenleme adımı varsa atayan kişinin de bu belgeyi düzenleyebilmesi gerekir. Kilitli, yayımlanmış kontrollü belgede önce normal FileHub revizyonunu başlatın.
3. A’nın üyeleri belgeyi kendi belge listelerinde görür. İçeriği önizleyebilir, **Adımı onayla** veya gerekçe girerek **Adımı reddet** diyebilir. Salt görüntüleme adımı ayrıca dosya indirme, paylaşma, eski sürümleri görme veya düzenleme izni vermez.
4. A onayladığı anda A’nın **bu akıştan gelen** erişimi kapanır, B’ninki açılır. B yeni dosya sürümü yükleyebilir veya belge bilgilerini güncelleyebilir. Akış aynı adımda kalır. B onay verdiğinde karar güncel sürüme yazılır. Önceki kararlar kendi sürümlerini korur. Son adımda geçici erişim biter.
5. Ret sonraki adıma geçişi durdurur. Ret gerekçesi ve kararı veren kişi geçmişte kalır. Yetkili kişi yeniden atama yapabilir. Rol üyeliği değişince yeni istekte güncel üyelik kullanılır. Belge sahibinin ve önceden bağımsız erişimi olan kullanıcıların kalıcı izinleri korunur. Erişim veren bir akış etkinken içerik değişikliği yalnız sıradaki düzenleme adımında yapılabilir.

| Durum | Davranış |
| --- | --- |
| Kimler kart olabilir? | Kurumun etkin üyeleri, departmanları, çalışan unvanları, portal rolleri, yönetici tanımlı özel roller ve eşlenmiş ERP departmanları. Kişileri adla arayabilirsiniz. Her kart güncel üye sayısını gösterir. |
| Bir rolde birden fazla kişi var | Belgeye erişebilen güncel üyelerden birinin teyidi o adımı tamamlar. Aynı anda gelen işlem ikinci bir teyit oluşturmaz. |
| Taslak veya geçersiz bağlantı | 1–64 kart dallanıp birleşebilir. Birden çok başlangıç için **Birden fazla kart birlikte başlasın** seçilir. Başlangıca toplu alıcı eklediğinizde bu ayar otomatik açılır. Döngü, kendine bağlantı ve tekrarlı bağlantı kabul edilmez. |
| Yetki veya üyelik sonradan değişir | Tasarım yetkisi belgeyi görme, atama veya başkası adına okuma yetkisi vermez. Teyit sırasında güncel üyelik ve belge erişimi yeniden kontrol edilir. Uygun okuyucu kalmazsa yönetici rol üyeliğini düzeltebilir veya belge sorumlusu atamayı gerekçeyle iptal edebilir. |
| Şablon değişir veya arşivlenir | Her yayın ayrı sürümdür. Belgeye atama sırasında kartların adları, işlemleri ve aralarındaki bağlantılar saklanır. Arşivleme yeni atamaları kapatır. Mevcut atamalar ve geçmiş teyitler korunur. |
| Belge sürümü değişir | Salt okuma teyidinde yeni sürüm için ayrı atama gerekir. Bir düzenleme ve onay adımında kaydedilen yeni sürüm, aynı akışta sonraki karara taşınır. Geçmişi görme izni olanlar önceki sürümlerin kararlarını inceleyebilir. |
| İptal, tekrar veya çakışma | Bir belge sürümünde aynı anda bir geçerli atama bulunabilir. İptal gerekçesi geçmişte saklanır. İptalden sonra yeniden atama yapılabilir. İki tasarımcı aynı şablonu düzenlerse eski revizyondan gelen kayıt reddedilir. |

## ERP departman dizini

Portal API ortamında `FLOW_ERP_API_URL`, `FLOW_ERP_READ_TOKEN`, `FLOW_ERP_TENANT_ID` ve `FLOW_ERP_ORGANIZATION_ID` birlikte tanımlanır. İlk değer ERP’nin `/api` taban adresi, son değer portal kurumunun sayısal kimliğidir. Üretimde HTTPS ve yalnız okuma izni olan bir servis hesabı kullanın. Erişim belirtecini gizli değer deposunda tutun.

Yönetici **ERP departmanları → ERP’den güncelle** ile hesabın kurumunu `GET /iam/me` üzerinden doğrulatır. Dizin `GET /organizations?type=department&isActive=true` üzerinden okunur. Departmanlar kalıcı ERP kimlikleriyle izlenir. Her birini portalda karşılık gelen departmanla açıkça eşleyin. Aynı ada sahip birimlere otomatik üyelik verilmez. Başarılı senkronizasyonda artık dönmeyen birimler pasife alınır. Kesinti veya geçersiz kuruma ait yanıt son başarılı eşlemeyi korur. ERP bağlantısı kurulmadan da yerel dizin ve özel roller kullanılabilir.

## Veri sahipliği ve kabul testi

Portal, şablonları, yayımlanmış sürümleri, kart sırasını, kurum rollerini, ERP eşlemelerini ve tasarım değişikliklerinin günlüğünü kendi PostgreSQL veritabanında tutar. FileHub, belge sürümüne bağlı atamaları ve kişi bazındaki teyitleri kendi PostgreSQL veritabanında saklar. İki uygulama kimliği doğrulanmış, salt okunur bir iç API üzerinden haberleşir. Bu özellik için ayrı bir servis gerekmez. Yerel demo Node ve PostgreSQL süreçlerini doğrudan başlatır. Docker ile kurulumda portalın ERP değişkenleri kökteki Compose dosyasından verilebilir. Portal akış dizini geçici olarak yanıt vermezse FileHub kayıtlı geçmişi gösterir ve yeni işlem kabul etmez.

Temel kontroller için depo kökünde `npm test` çalıştırın. Gerçek tarayıcı kabulü için örnek verileriyle **ayrı bir yerel profil** açın. PowerShell’de örneğin `$env:MEDITECH_DEMO_PROFILE='akis-kabul'` belirleyip `npm run demo` çalıştırın. Aynı profil ve portlarla ikinci terminalde `npm run demo:check:flows` komutunu verin. İkinci bir demo eşzamanlı çalışıyorsa iki terminalde de `DEMO_PORTAL_PORT`, `DEMO_FILEHUB_PORT`, `DEMO_API_PORT`, `DEMO_PORTAL_PG_PORT` ve `DEMO_STORAGE_PORT` için boş portlar seçin. Senaryo raporu ve ekran görüntüleri profilin `.local/birlesik-demo-<profil>/akis-kabulu/` klasörüne yazılır. Test belgeleri ve roller yalnız seçili test ortamında oluşturulur.

ERP eşleme ve kesinti senaryosunu da tekrarlamak için [kabul iş akışındaki](../.github/workflows/birlesik-kabul.yml) yerel ERP değişkenlerini aynı değerlerle iki terminalde de ayarlayın. Test bu modda yalnızca kendi açtığı yerel HTTP servisini kullanır. Canlı ERP’ye erişim bilgisi gerekmez.

11 Aralık 2026 yerel kabulünde [69 ekran kontrolü](kullanici-kabulu/2026-12-11/ekranlar.json), [58 olumlu ve 52 olumsuz kullanıcı senaryosu](kullanici-kabulu/2026-12-11/sonuclar.json) ve [25 iş akışı senaryosu](kullanici-kabulu/is-akislari/sonuc.json) geçti. Ayrı tarayıcı oturumlarında iki alıcı aynı anda onay verdi ve her karar kendi adıyla kaydedildi. Bir başka belgede ilk kişi birinci sürümü onayladı, ikinci kişi yeni sürüm yükleyip onu onayladı. Genel Müdür ancak ikisinin de kararı tamamlandığında işlem yapabildi. Şablonsuz okuma teyidinde bir kişinin görevi bitince diğerinin görevi açık kaldı. Geçersiz toplu seçim, erken onay, ret ve iptal de sınandı.
