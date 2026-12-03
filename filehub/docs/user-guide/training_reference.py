"""Workflows, troubleshooting, scenarios, quick start and plain-language glossary."""
def render_reference(section,heading,p,steps,table,picture,go):
    section(6,'İş akışları ve süreç şemaları')
    p('Bu şemalar işlemlerin sırasını gösterir. Her ok herkese açık bir düğme değildir: kişinin izni, belgenin durumu ve kurum kuralı uygun olmalıdır. Kurumunuzda daha kısa bir akış varsa bazı ara adımlar bulunmayabilir.')
    heading('6 1 Dosyadan onaylı belgeye',2,'Flow1')
    picture('40-akis-belge','Belge yaşam döngüsünün temel sırası')
    steps(['Dosyayı bilgisayarınızda hazırlayın veya okunaklı tarayın. Önce doğru ve tamamlanmış dosya olduğundan emin olun.','Kontrollü hedef alanı seçip Belge Yükle formunu doldurun. Taslak kayıt ve ilk dosya sürümü oluşur.','Dosya işlenince asıl içerikle kayıt bilgilerini karşılaştırın. Tür, numara, tarihler ve zorunlu ek alanları doğrulayın.','İncelemeye gönder veya Onaya gönder ile kurum akışını başlatın. İnceleyen görüşünü yazar; sonraki adıma havale eder.','Teknik kontrol adımı varsa yetkili Kontrol edildi kullanır. Nihai yetkili güncel dosyayı okuyup karar verir.','Onaylı içerikte değişiklik gerektiğinde revizyon başlatın. Yeni sürümü ekleyip tekrar incelemeye gönderin; eski onaylı dosyayı geçmişte koruyun.'])
    p('İade, “düzelt ve geri gönder” anlamındadır. Ret, o sunuma olumlu karar verilmediğini belirtir. Her ikisinde gerekçeyi okuyun. İptal veya arşiv farklı işlemlerdir; eksik bir tarihi düzeltmek için iptal etmeyin.',boldlead='Karar noktası')
    heading('6 2 Gelen belgenin kabul edilmesi',2,'Flow2',True)
    picture('41-akis-kabul','Belge Kabulden doğru çalışma alanına geçiş')
    steps(['Kabul sorumlusu gelen dosyayı yükler. Doğrudan dosya seçimi veya tür ve belge bilgileriyle yükleme yolu kullanılır.','Metin çıkarımını ve işlem durumunu kontrol eder. Sistem önerisini asıl dosyayla karşılaştırır.','Tür güvenle belirlenmiş ve güvenli otomatik kural uygunsa kayıt hedefe yönlenebilir. Belirsiz, hassas veya düşük güvenli kaydı kişi kontrol eder.','Gereken uzman yalnız ilgili kaydı görmeliyse belgeye özel erişim verilir; bütün kabul alanı açılmaz.','Yetkili kişi türü ve hedefi doğrulayıp yönlendirir. Aynı kayıt hedef departmanda bulunur, kabul bekleme listesinden çıkar.','Hedef ekip belgeyi kurum akışına alır. Kabulden yönlendirilmek nihai belge onayı değildir.'])
    p('Bir kaydı görebilen çalışan ile kabul alanını yöneten sorumlu farklı kişiler olabilir. Uzmanın belgeyi okuması yönlendirme kuralını değiştirme hakkı vermez. Hedefte yazma izni olmayan kullanıcı listeden genel kabul yönlendirmesini tamamlayamaz.',boldlead='Erişim ayrımı')
    heading('6 3 Bir kişiye doğru erişimi verme',2,'Flow3',True)
    picture('42-akis-erisim','Görev ihtiyacından sınırlı belge erişimine')
    table(['Sorulacak soru','Uygun karar'],[('Kişinin bütün alanla işi var mı?','Varsa ihtiyaca uygun alan üyeliği; yoksa tek belge için bütün alanı açmayın.'),('Belirli birimin belgelerinde düzenli görevi var mı?','Uygun birim ve kapsamla belge rolü ataması değerlendirin.'),('Yalnız bir kaydı geçici inceleyecek mi?','Belgeye özel görüntüleme ve gerekiyorsa indirme; uygun bitiş tarihi.'),('Onay veya düzenleme yapması gerekir mi?','Okuma izninden ayrı işlem izni gerekir; durum, gizlilik ve görev ayrılığı ayrıca denetlenir.'),('İş tamamlandı mı?','Geçici izni kaldırın veya süresinin bittiğini doğrulayın; diğer izin kaynaklarını da gözden geçirin.')])
    heading('6 4 Saklama değerlendirmesi ve ZIP farkı',2,'Flow4',True)
    picture('43-akis-saklama','Politikadan incelemeye: bu sürümde fiziksel imha yoktur')
    p('Saklama politikası belge türüne göre koruma ve inceleme düzenidir. ZIP ise normal alan dosyalarının paketidir. Kayıt arşivi belge listesinin bir görünümüdür. Sağlayıcının tam sunucu yedeği sistem geri dönüşüne hizmet eder. Aynı kelimeyle “arşiv” denebilse de bu dört işlem birbirinin yerine geçmez.')
    table(['İşlem','Sonuç ve sınır'],[('Saklama incelemesi','Koşullar uygunsa talep ve farklı kişilerin kararı kaydedilir. Bu sürüm fiziksel dosya imha etmez.'),('Belgeyi arşivleme','Kayıt aktif görünümden arşiv görünümüne geçer; eski dosya ve geçmiş korunur.'),('Alan ZIP işi','İzin verilen normal dosyalar paketlenir. Yönetilen belge sürümleri için tam DMS yedeği sayılmaz.'),('Tam sunucu imajı','Operasyon/sağlayıcı sürecidir. Kullanıcı menüsünden başlatılan ZIP işinin karşılığı değildir.')])

    section(7,'Durumların anlamı ve yapılabilecek işlemler')
    p('Belgenin iş akışı durumu ile dosya işleme durumu farklıdır. “Aranabilir” dosyanın metni işlenmiştir demektir; belge “Taslak” olabilir. “Onaylandı” ise dosyanın her kullanıcıya açık olduğu anlamına gelmez.')
    heading('7 1 Belge durumları',2,'States1')
    table(['Durum','Anlamı ve sıradaki iş'],[
    ('Taslak','Hazırlık aşaması. Yetkili kişi dosya ve bilgileri tamamlar, uygun akışa gönderir.'),
    ('İncelemede','İçerik veya uygunluk incelenir. Görüş, iade ve akışa göre havale yapılır.'),
    ('Teknik kontrol bekliyor','Teknik kontrol sorumlusunun işi beklenir. İnceleme görüşü ile Kontrol edildi kararı farklıdır.'),
    ('Onay bekliyor','Nihai yetkili karar verir. Güncel sürümü açıp geçmişi kontrol edin.'),
    ('Onaylandı','Karar kaydedilmiştir; onaylı sürüm ve yayın bilgisi ayırt edilir. Değişiklik için revizyon gerekir.'),
    ('Reddedildi','Bu sunum için olumlu karar verilmemiştir. Gerekçeyi okuyup uygun düzeltme yolunu kullanın.'),
    ('İade edildi','Düzeltme beklenir. İstenen eksik tamamlanıp yeniden gönderilir.'),
    ('Revizyonda','Onaylı belge üzerinde yeni çalışma yürür. Güncel çalışma ile son onaylı sürüm farklı olabilir.'),
    ('İptal edildi','Kayıt iptal olarak işaretlenmiştir; dosyaları fiziksel imha etmez. Normal aktif listede bulunmayabilir.'),
    ('Arşivlendi','Kayıt arşivi görünümüne alınmıştır. Yetki ve durum uygunsa arşivden çıkarma değerlendirilebilir.')])
    heading('7 2 İşleme kabul ve normal aktarım',2,'States2')
    table(['Durum veya gösterge','Ne yapmalısınız'],[
    ('Bekliyor / İşleniyor','Dosya güvenlik ve metin işleme sırasındadır. Sunucu modunda sekme kapanabilir; normal büyük dosya aktarımı bununla aynı değildir.'),
    ('Aranabilir','Metin çıkarılmıştır. OCR ile çıkan kritik rakam ve isimleri asıl dosyadan doğrulayın.'),
    ('İşleme hatası','Belge işleme görünümünde nedeni okuyun. Uygun yetkiyle yeniden işleme deneyin; sürekli hata için destek isteyin.'),
    ('Kontrol gerekli','Kabul türü/hedefi insan tarafından doğrulanmalıdır. Tahmini türü körlemesine kabul etmeyin.'),
    ('Yönlendirildi','Kayıt hedef alana geçmiştir. Kabul bekleyen listesinde aramak yerine hedefte aynı numarayı bulun.'),
    ('Yükleniyor / Duraklatıldı / Bağlantı bekleniyor','Normal aktarım panelinde ilgili satırı takip edin; ağ ve tarayıcı durumunu kontrol edin.'),
    ('Tamamlandı','Normal aktarım sonuçlanmıştır. Doğru klasörde dosyayı açıp kontrol edin.'),
    ('Sonuç doğrulanıyor','Dosya aktarımının kesin sonucu kontrol ediliyor olabilir. Aynı dosyayı tekrar tekrar göndermek yerine doğrulamayı bekleyin.')])
    heading('7 3 Alan arşiv ve saklama durumları',2,'States3',True)
    table(['Durum','Anlamı'],[
    ('Alan hazırlanıyor','Depolama bağlantısı kuruluyor; henüz kullanıma hazır değil.'),('Alan etkin','Alan depolama servisine bağlıdır; sizin izinleriniz yine gereklidir.'),('Kurulum hatası','Alan hazırlığı tamamlanmadı. Yetkili sahibi yeniden denemeyi kullanabilir.'),('Alan kapalı','Normal dosya erişimi ve belge yazma işlemleri engellenir. Geçerli belge izni ile kayıt salt okunur görülebilir.'),
    ('ZIP kuyruğa alındı / işleniyor','Paket hazırlanıyor; dosya henüz indirilebilir değildir.'),('ZIP tamamlandı','İzin ve geçerlilik uygunsa paket alınabilir.'),('ZIP başarısız / iptal / süresi doldu','Başarı sayılmaz; açıklamayı ve güncel yetkiyi kontrol edin.'),
    ('Politika atanmamış','Belgeye uygun politika bağlanmamış. Onaylı politika olmadan rastgele gün sayısı vermeyin.'),('Saklama kilidi','Özel koruma var. Sürenin dolması bu kilidi kaldırmaz.'),('Belge türü değişmiş','Bağlı politika türünü yetkili yeniden değerlendirmelidir.'),('Süresiz saklama','Süre sonunda imha incelemesi beklenmez.'),('Başlangıç tarihi eksik','Seçilen başlangıç dayanağı için tarih yoktur; düzeltme ve yeniden bağlamayı değerlendirin.'),('Süre dolmadı','Politika süresi henüz tamamlanmadı.'),('Aktif belge / kapalı alan / işleme bekliyor','Bu koruma koşulu nedeniyle inceleme adayı olamaz.'),('İmha incelemesine aday','Yalnız inceleme koşulları oluşmuştur. İmha yapılmış veya silme izni verilmiş değildir.')])

    section(8,'Bildirimler uyarılar ve sistem mesajları')
    p('Bildirim size bir işi veya değişikliği haber verir. Okundu yapmak, görevi tamamlamak veya onay vermek değildir. İşlemi ilgili belgenin içinde yapın. Yetkiniz değişirse geçmiş bildirimin belge bağlantısı artık açılmayabilir.')
    table(['Mesajın konusu','Anlamı ve beklenen davranış'],[
    ('İş akışı veya görev bildirimi','İlgili kaydı açın; aşamayı, güncel sürümü ve sizden beklenen işi okuyun. Kararı belge ekranından verin.'),
    ('İşleme bildirimi','Dosyanın metin/güvenlik işlemi sonucunu kontrol edin. Aranabilir durumunu kurumsal onay sanmayın.'),
    ('Hatırlatma','Görev veya tarihle ilgili gecikmeyi değerlendirmeniz içindir. Aynı görevi mükerrer kayda dönüştürmeyin.'),
    ('Kota uyarısı','Kullanım kapasite eşiğine yaklaştı. Belge silerek acele alan açmak yerine alan sahibiyle sınırları ve arşiv yaklaşımını görüşün.'),
    ('Yetki uyarısı','İşlem izni veya kapsam eksik olabilir. Hesabı, birimi, gizliliği, süreli izni ve açık ret kuralını kontrol ettirin.'),
    ('Zorunlu alan uyarısı','Belirtilen kutuyu tamamlayın. Dinamik alanın hangi belge türüne ait olduğuna bakın.'),
    ('Başarı mesajı','İşlem kaydedilmiştir; yine ilgili listede sonuç doğrulayın. Pencereyi kapatmak kaydedilmiş işlemi geri almaz.'),
    ('İşlem sürüyor','Yanıt beklenir. Birkaç kez basmak ikinci işlem veya çakışma doğurabilir.'),
    ('Güncel olmayan kayıt','Başka kullanıcı veya işlem kaydı değiştirmiş olabilir. Yenileyip güncel bilgiler üzerinde yeniden değerlendirin.'),
    ('Bağlantı hazır değil / kapalı','İsteğe bağlı servis kullanılabilir durumda değildir. Kişisel parola veya anahtar girerek aşmaya çalışmayın.')])
    heading('Mesajı okurken dört kontrol')
    steps(['Ekranın başlığını ve hangi kayıt üzerinde olduğunuzu okuyun.','Mesajın hata mı, uyarı mı, başarı mı olduğunu ayırt edin.','Mesajdaki alan veya iş adıyla ilgili formu kontrol edin.','İşlemin sonucunu listeden veya geçmişten doğrulayın; belirsizse tekrar tıklamadan destek isteyin.'])
    p('Destek için mesajın metni, tarih/saat ve belge numarası yeterli bir başlangıçtır. Parola, sıfırlama kodu, oturum bağlantısı veya gereksiz kişisel içerik göndermeyin.')

    section(9,'Hatalar ve çözüm adımları')
    p('Önce hatanın hangi aşamada olduğunu belirleyin: giriş, form, dosya aktarımı, belge işleme veya iş akışı. Aynı işlemi başka alanda yeniden yaparak çözmeye çalışmak yanlış belge ve fazla erişim üretebilir. Aşağıdaki sıra güvenli ilk kontroller içindir; sunucu ayarını değiştirme talimatı değildir.')
    cases=[
    ('Giriş başarısız','Hesap adını ve klavye durumunu kontrol edin. Yerel mi ERP hesabı mı olduğuna bakın. Sık deneme yapmayın; parola unutulduysa doğru sıfırlama yolunu kullanın.'),
    ('Sıfırlama kodu çalışmıyor','Eksiksiz kodu, süresini ve daha önce kullanılıp kullanılmadığını kontrol edin. Yeni kod için yöneticinize başvurun; kodu destek mesajına yapıştırmayın.'),
    ('Yeni parola kabul edilmiyor','En az 12 karakter, büyük/küçük harf, rakam ve özel karakter; tekrar alanı bire bir aynı olmalı. ERP parolası FileHub formundan yönetilmez.'),
    ('Oturum sona erdi','Formu yeniden göndermeden önce kendi hesabınızla giriş yapın. Önceki işlemin listede tamamlanıp tamamlanmadığını kontrol edin.'),
    ('Ortak alan bulunamıyor','Aramayı temizleyin. Alan özel, kapalı veya henüz hazırlıkta olabilir. Sahibi üyeliği kontrol etsin; aynı alanı yeniden oluşturmayın.'),
    ('Belge listesi boş','Doğru görünüm ve filtreleri kontrol edin. Kabulden yönlendirilmişse hedefte; arşivliyse Kayıt arşivinde arayın. Erişim olmaması da boş sonuç verebilir.'),
    ('Belge başlığı var ama içerik açılmıyor','Görüntüleme ile indirme izni farklıdır. Dosya içeriğini açmak için gerekli indirme hakkını kontrol ettirin; asıl dosya işleme durumuna da bakın.'),
    ('Belge türü seçilemiyor','Daha kısa kelimeyle arayın ve gerçek seçeneğe tıklayın. Pasif tür yeni kayda kapanmış olabilir; katalog sorumlusuna haber verin.'),
    ('Manuel numara engellendi','Türün kod politikasını okuyun. Otomatik üretim için numarayı boş bırakın; gerekçe isteniyorsa nedenini doldurun. Yalnız yönetici kuralını aşmayın.'),
    ('Numara zaten var','Yeni belge mi mevcut kaydın yeni sürümü mü olduğuna karar verin. Gerçekten yeni kayıtsa uygun yeni/otomatik numara kullanın.'),
    ('Dinamik alan kabul edilmiyor','Türü ve yıldızlı alanı kontrol edin. Sayıya birim yazmayın; tarih gerçek gün, seçenek listede tanımlı değer olmalı. Min/max ve uzunluk sınırlarına uyun.'),
    ('Dosya çok büyük veya desteklenmiyor','Belge formunda 20 MiB ve desteklenen tür sınırı vardır. Geçerli dosyayı hazırlayın; uzantı değiştirmek dönüştürme değildir.'),
    ('Kota dolu','Alan ve hesap kotasını ayırın. Sahibi kapasiteyi kontrol etsin. Kullanılan miktarın altına kota düşürülemez; gerçek belgeleri acele silmeyin.'),
    ('Aktarım durdu','Ağı kontrol edin; panelde duraklama/hata durumunu okuyun. Devam et veya istenirse aynı orijinal dosyayı yeniden seçin. Değişmiş dosyayı aynı aktarım sanmayın.'),
    ('Dosya işleminin sonucu belirsiz','Doğrulama/kurtarma sürerken aynı içeriği tekrar yüklemeyin. Listeyi ve işlem durumunu kontrol edin; sürerse dosya adı, boyutu ve saatiyle destek isteyin.'),
    ('OCR tamamlanmıyor','Belge işleme görünümünde hatayı okuyun. Okunaksız tarama varsa daha iyi kopya hazırlayın. Uygun yetkiyle yeniden işleme; tekrarlıyorsa destek.'),
    ('Güvenlik taraması dosyayı reddetti','Dosyayı başkasına göndererek veya uzantısını değiştirerek aşmayın. Kaynağı ve güvenliği kurumun teknik sorumlusuyla inceleyin.'),
    ('Onay düğmesi yok','Doğru aşama, işlem izni, görevli, gizlilik, açık ret, kilit ve görev ayrılığına bakın. Hazırlayanın kendi nihai onayı engellenebilir.'),
    ('Görev adayı listede yok','Kişinin aktif hesabını ve bu belgeyi görme yetkisini kontrol ettirin. Bütün alanı şirkete açmak gerekli çözüm değildir.'),
    ('Hedef departman listede yok','Hedef etkin ve açık olmalı; kullanılan yönlendirme yoluna göre gereken yükleme/aktarım yetkisi bulunmalı. Alan adı aramasıyla yetki oluşmaz.'),
    ('Bilgileri kaydet çalışmıyor','Durum düzenlemeyi kilitliyor olabilir. Onaylı kayıt için revizyon gerekir. Başka kişi değiştirdiyse güncel belgeyi açıp yeniden değerlendirin.'),
    ('İlişki eklenemiyor','İki belgenin yetkisini ve durumunu kontrol edin. Kendine bağ veya hiyerarşik döngü oluşturmayın. Kayıt numaralarını karşılaştırın.'),
    ('Saklama adayı oluşmuyor','Politika sürümü, tür, başlangıç tarihi, süre, kilit, alan durumu ve aktif süreç değerlendirmesini okuyun. Aday olmaması hata olmayabilir.'),
    ('Saklama onayı sayılmıyor','Talep sahibi, aynı kişi veya vekil bağımsız ikinci onay sayılmaz. Gereken farklı kişilerin güncel yetkileri olmalıdır.'),
    ('ZIP indirilemiyor','İş tamamlandı mı, paket süresi veya erişim değişti mi, kurum arşiv politikası açık mı kontrol edin. ZIP dosyasını tam sistem yedeği sanmayın.'),
    ('Dış bağlantı açılamıyor','Bitiş, parola, iptal, alanın kapanması ve paylaşım politikasını kontrol edin. İç kullanıcı hakkı dış bağlantının açık olduğu anlamına gelmez.'),
    ('Rol silinemiyor','Sistem rolü veya hâlen kullanılan atama olabilir. Önce bağlı kişileri ve görevleri değerlendirin; izinleri acele kaldırmayın.'),
    ('Gmail veya AI pasif','Canlı profilde kapalıdır. Temel yükleme ve belge akışı kullanılabilir; yetkili teknik ekibin ayrı servis kararı gerekir.')]
    table(['Karşılaşılan durum','İlk çözüm ve kontrol'],cases)
    heading('Destek talebini hazırlama',2,'Support',True)
    steps(['Ekran adı, belge numarası veya alan adı, tarih/saat ve son yaptığınız adımı yazın.','Hata mesajını aynen aktarın; varsa hata kodunu ekleyin. Dosya türü ve boyutunu belirtin.','Dosyanın veya işlemin listede oluşup oluşmadığını söyleyin. Tekrar deneme yaptıysanız bunu da belirtin.','Gerekli ekran görüntüsünde kişisel ve gizli içeriği kapatın. Parola, kod, anahtar veya oturum bağlantısını eklemeyin.'],keep_last=True)
    p('Örnek: “6 Ekim 10.15, Belge Merkezi, TO-2026-001. Yeni sürüm yüklerken boyut uyarısı aldım. PDF 24 MiB; yeni sürüm listede oluşmadı.” Bu açıklama, yalnız “sistem çalışmıyor” demekten daha kolay çözülebilir.')

    section(10,'Sık sorulan sorular')
    heading('Günlük kullanımda merak edilenler',2)
    faqs=[
    ('Belgenin kendisi nereden gelir?','Sizin hazırladığınız, size gönderilen veya taradığınız gerçek dosyadan. FileHub dosyayı kayıt, sürüm, erişim ve süreç bilgileriyle yönetir.'),
    ('Dosya Yükle ile Belge Yükle aynı mı?','Hayır. Normal dosya aktarımı klasörde içerik saklar. Belge Yükle dosyayla birlikte numara, tür ve iş akışı kaydı oluşturur.'),
    ('Şirket içi alanı herkes görür mü?','Aktif şirket kullanıcıları normal dosya görüntüleme/indirme hakkı elde edebilir. Belge işlemleri gizlilik ve belge kurallarına ayrıca bağlıdır.'),
    ('Onaylanmayan belge görünmez mi?','Hayır; erişimi olan kişi taslağı görebilir. Onay ve erişim ayrı kararlardır. Hazırlık dosyasını uygun özel alanda tutun.'),
    ('Kabul alanına üye olmadan belge görebilir miyim?','Geçerli belgeye özel veya uygun rol erişiminiz varsa ilgili kayıt görülebilir. Bu, kabulün bütün dosyalarını ve yönetim araçlarını açmaz.'),
    ('Atandığım görev niye görünmüyor?','Atama erişim vermez. Görüntüleme, gizlilik, izin süresi ve filtreleri kontrol ettirin.'),
    ('Sistem yöneticisi her belgeyi okuyabilir mi?','Unvan tek başına her özel/gizli içeriği açmaz. Kurumun ayrıca tanımlı ayrıcalıklı hesap politikaları bulunabilir; normal erişim hesabına bunları genellemeyin.'),
    ('Bir belgeye indirme vermeden okuma verebilir miyiz?','Kayıt bilgilerinin görüntülenmesi ile asıl dosya içeriği farklıdır. İçeriği önizlemek/indirmek için indirme izni gerekebilir.'),
    ('Tür adını kutuya yazmak yeterli mi?','Hayır; katalogdaki sonucu seçin. Katalogda olmayan yeni türü yalnız yetkili yönetici tanımlar.'),
    ('Yüzlerce türü nasıl bulurum?','Tür aramasında kısa ve belirgin kelime kullanın. Kurum ortak adlandırmayı korusun; aynı anlamda yeni tür açmayın.'),
    ('Yeni yüklemede neden Proje yok?','Yeni yükleme bu alan olmadan düzenlendi. Eski kayıtta veya gelişmiş filtrede Proje bilgisi bulunabilir.'),
    ('Ana kod ve alt kod klasör mü?','Hayır. Numara şemasındaki anlamlı parçalardır. TO, yıl ve sıra gibi parçalar kaydı tanımlar; erişim vermez.'),
    ('Numarayı boş bırakabilir miyim?','Geçerli kod şeması otomatik üretir. Departman kodu gibi koşullu alan isteniyorsa onu doldurun.'),
    ('Yeni dosyamı başka belge olarak mı yüklemeliyim?','Aynı belgeye ait düzeltmeyse mevcut kayda yeni sürüm ekleyin. Onaylı içerikte önce revizyon açın.'),
    ('Güncel sürüm daima onaylı mı?','Hayır. Revizyonda çalışma sürümü farklıdır. Sürümler bölümündeki güncel ve onaylı etiketlerini okuyun.'),
    ('OCR metni hukuki veya teknik doğrulama mı?','Hayır. Aramayı ve okunabilirliği destekler; rakam ve isim hatası olabilir. Asıl dosyayı karşılaştırın.'),
    ('Görüş bildirince onay tamamlanır mı?','Hayır. Görüş ayrı kayıttır; uygun karar/havale düğmesi iş akışını ilerletir.'),
    ('Bildirim okundu olunca görev biter mi?','Hayır. Bildirimi belgeyi açmak için kullanın; gereken işi belgenin içinde tamamlayın.'),
    ('İlişki ekleyince hedefi herkes görür mü?','Hayır. Her iki kayıt için erişim ayrı denetlenir.'),
    ('Saklama günü dolunca belge silinir mi?','Hayır. Koşullar uygunsa inceleme adayı olur. Bu sürüm fiziksel imha yapmaz.'),
    ('365 gün kurumun saklama süresi mi?','Hayır; yalnız eğitim örneği. Gerçek politika ilgili kurum sorumluları tarafından onaylanmalıdır.'),
    ('ZIP bütün sistemin yedeği mi?','Hayır. Normal alan dosyaları paketidir. DMS sürüm, yetki, karar ve veritabanı dahil tam sistem geri dönüşü ayrı operasyondur.'),
    ('Yetkiyi kaldırdık, neden hâlâ görüyor?','Başka alan üyeliği, birim rolü veya belge izni geçerli olabilir. Bütün yetki yolları değerlendirilmelidir.'),
    ('Hata olunca aynı dosyayı yeniden yükleyeyim mi?','Önce kayıt ve aktarım sonucunu kontrol edin. Belirsiz işlemi tekrarlamak mükerrer kayıt oluşturabilir.')]
    for i,(q,a) in enumerate(faqs,1):
        heading(f'{i}. {q}',3);p(a)

    section(11,'İpuçları iyi kullanım alışkanlıkları ve kontroller')
    table(['Alışkanlık','Günlük kullanım örneği'],[
    ('Başlığı işin adıyla yazın','“Yeni belge” yerine “Hat A Ekim saha ölçüm raporu”. İnsan ve arama aynı kaydı daha kolay bulur.'),
    ('Türleri tutarlı kullanın','Aynı raporu bir gün Diğer, bir gün alakasız başka türde açmayın. Katalogda eksik varsa tür sorumlusuna bildirin.'),
    ('Kopya yüklemeden önce arayın','Aynı numara veya başlık var mı kontrol edin. Düzeltme yeni sürüm olabilir.'),
    ('Numarayı otomatik üretime bırakın','Kurum politikası uygunsa elle sıra saymayın; manuel kullanım gerektiğinde anlamlı gerekçe yazın.'),
    ('Dosya ile bilgiyi karşılaştırın','Belge tarihi, ölçüm tarihi ve son geçerlilik farklı olabilir. Etiketin doğru olması yanlış PDFyi düzeltmez.'),
    ('Erişimi ihtiyaca göre sınırlayın','Tek saha notunu inceleyecek uzmana bütün kabul alanını değil ilgili kaydı açın.'),
    ('Kişisel evrakı geniş alana koymayın','İK personel belgesi için özel alan ve uygun gizlilik kullanın; yalnız “Birim içi” etiketine güvenmeyin.'),
    ('Gerekçeyi somut yazın','“Eksik” yerine “2. sayfadaki ölçüm tarihi eklenmeli”. Sonraki kullanıcı ne yapacağını anlar.'),
    ('Onay öncesi sürümü okuyun','E-posta eki eski olabilir. FileHubda güncel dosyayı açıp kontrol edin.'),
    ('Dış paylaşımı iş bitince kapatın','Süreli/parolalı bağlantıyı yalnız uygun içerikle kullanın. İptal edilmiş bağlantının eski dış kopyaları yok olmaz.'),
    ('Geçici görevleri süreli yapın','Vekalet ve belge erişiminde bitiş tarihini kullanın; bitince gözden geçirin.'),
    ('Ağ hatasında önce sonucu doğrulayın','Paneli, listeyi ve geçmişi kontrol edip sonra tekrar denemeye karar verin.')])
    heading('İşlem öncesi ve sonrası kısa kontrol')
    steps(['Önce: doğru hesap, doğru alan, doğru belge numarası ve gerçek dosya mı?','Önce: gerekli tür, gizlilik ve erişim kuralı doğru mu?','Sonra: işlem tamamlandı mı; yeni kayıt veya sürüm listede var mı?','Sonra: beklenen durum, görevli ve karar geçmişi oluştu mu?','Sonra: dış paylaşıma veya teslimata uygun dosya sürümü mü?'])

    section(12,'Uçtan uca kullanım senaryoları')
    p('Bu senaryolar eğitim çalışmasıdır. Örnek tür ve roller kurumunuzda tanımlı olmayabilir; gerçek işlemden önce tanımları kontrol edin. Eğitimde sentetik dosyalar kullanın. Teknik hesap doğruluğu mühendislik sorumlularının; personel verisi kapsamı İK sorumlularının kararıdır.')
    scenarios=[
    ('İK yeni çalışan oryantasyon kaydı',
     'Oryantasyon kontrol listesi hazırlanmış. Hazırlayanın özel İK alanına yükleme ve belge düzenleme; inceleyenin ve onaylayanın uygun yetkileri var.',
     ['Kontrol listesini PDF olarak kaydedin; çalışan için gereksiz kişisel bilgileri eklemeyin.','Belge Merkezi > Belge Yükle. Özel İK alanı ve kurumun uygun oryantasyon türünü seçin. Başlık: “Ekim 2026 oryantasyon kontrol listesi”.','Numarayı kurum şemasına bırakın. Tarihi ve varsa eğitim adı/tarihi ek alanlarını doldurun. Gizlilik ve erişimi içeriğe göre değerlendirin.','Yükle ve işle. Önizleme ile kayıt bilgilerini karşılaştırın. İşleme tamamlanınca İncelemeye gönder kullanın.','İK inceleyeni aynı kayıt üzerinde somut görüş yazar ve uygun aşamaya havale eder. Nihai yetkili dosyanın güncel sürümüne karar verir.','Onay geçmişinde karar, kişi, zaman ve sürümü kontrol edin. Eğitim tamamlandığında kurumun gerçek saklama politikasını yetkili ayrıca değerlendirsin.'],
     'Tek bir kayıt, ilk dosya sürümü ve izlenebilir karar geçmişi vardır. Yetkisiz çalışanlar personel belgesini göremez.',
     'Tür yoksa alakasız tür seçmeyin; katalog sorumlusu tanımlasın. Onay düğmesi yoksa hazırlayana yönetici rolü vermek yerine doğru aşama ve görev ayrılığını kontrol edin.'),
    ('Teknik Ofis saha ölçüm raporu',
     'Hat A ölçüm dosyası ve eğitimde tanımlı Hat ölçüm raporu türü var. Bu türde hat kesimi, kilometre ve ölçüm tarihi zorunlu.',
     ['Bilgisayarınızda raporun okunaklı ve tamamlanmış kopyasını hazırlayın. Belge Merkezi > Belge Yükle açın.','Demiryolu Teknik Ofis alanını seçin. Hat ölçüm raporu türünü katalogdan seçin; başlık “Hat kesimi A saha ölçüm raporu”.','Hat kesimi: Hat kesimi A; Kilometre bilgisi: 12+450; Ölçüm tarihi: 06.10.2026. Belge tarihi farklıysa gerçek tarihi girin.','Numarayı boş bırakın; örnek şema TO-yıl-sıra üretebilir. Bu formatın canlıda hazır olduğunu varsaymayın. Etiket: hat-a, ölçüm.','Yükleme bitince PDFyi ve ek alanları karşılaştırın. İnceleme ve varsa teknik kontrol adımlarını sırayla uygulayın.','İnceleyen eksik varsa gerekçeli iade verir. Hazırlayan aynı kaydı düzeltir, gerekirse yeni sürüm yükler ve tekrar gönderir.','Nihai onaylayan güncel dosyayı ve teknik kontrol geçmişini inceler; karar sonrası onaylı sürümü doğrular.'],
     'Rapor numara, ek bilgiler, dosya sürümleri ve kontrol/onay kanıtıyla birlikte tutulur.',
     '12+450 sayısal alan formatı değildir; eğitimde metin alanıdır. Kurum farklı alan tanımladıysa onun kuralını izleyin. FileHub ölçümün mühendislik doğruluğunu kendiliğinden hesaplamaz.'),
    ('Gelen saha notunu yalnız uzmana açma',
     'Not Belge Kabulde kayıtlı. Elif kabul alanının üyesi değil; yalnız bu notu incelemesi gerekiyor.',
     ['Kabul sorumlusu doğru notun belge detayını açar. Erişim sekmesine girer.','Elifi seçer; görüntüleme ve dosyayı okuyabilmesi için gereken indirmeyi verir. Gereksiz düzenleme/onay seçmez. Uygun seviye, bitiş ve gerekçe girer.','Elif kendi hesabıyla Belge Kabule girer. Sınırlı erişim açıklamasını ve yalnız yetkili notu görür.','Notun başlığından dosyayı açıp içerik incelemesini yapar. Görüş yazması gerekiyorsa ayrıca ilgili yorum izni verilmelidir.','Kabul sorumlusu uzman bilgisini dikkate alır; doğru türü ve Teknik Ofis hedefini doğrulayıp yönlendirir.','Elifin işi bitince özel izin gözden geçirilir. Hedefteki erişim ayrı kontrol edilir; kabul alanının bütünü açılmaz.'],
     'Uzman gerekli belgeyi okur; kabulün diğer dosyaları, yükleme araçları ve kuralları korunur.',
     'Elif listeyi göremiyorsa önce doğru kullanıcı, belge izni, gizlilik ve bitişi kontrol edin. Görev atamasını belge erişimi yerine kullanmayın.'),
    ('Onaylı teknik raporda ölçü düzeltmesi',
     'TO numaralı rapor onaylı. Raporun bir ölçüsü düzeltilecek. Yetkili kişi revizyon ve sürüm işlemlerini yapabiliyor.',
     ['Belgeyi numarasıyla bulun. Sürümler sekmesinde mevcut onaylı dosyayı ve karar tarihini kontrol edin.','Revizyon oluştur açın; “İkinci sayfadaki ölçü saha tutanağına göre düzeltilecek” gerekçesini girin.','Bilgisayarınızdaki düzeltilmiş dosyayı Yeni sürüm yoluyla aynı kayda yükleyin. Yeni sıra numarasını doğrulayın.','Önizleme ve ek bilgilerde düzeltmenin birbiriyle tutarlı olduğunu kontrol edin.','Yeni çalışmayı tekrar akışa gönderin. İnceleme, teknik kontrol ve nihai onay güncel sürüm için yapılır.','Sürümler sekmesinden eski onaylı ile yeni onaylı dosyayı ayrı ayrı açın. Teslimde kurumun kabul ettiği doğru onaylı kopyayı kullanın.'],
     'Aynı belge numarasında eski ve yeni dosya ile her sürümün kararı korunur.',
     'Yeni dosyayı başka bağımsız belge olarak açmayın. Revizyondaki güncel çalışma henüz onaylı olmayabilir; etiketini kontrol edin.'),
    ('Rapor ile kontrol tutanağını ilişkilendirme',
     'İki kayıt erişilebilir ve ilişki yönetimi için uygun yetki/durumda. Hedefin gerçek belge numarası biliniyor.',
     ['Ölçüm raporunun İlişkiler sekmesini açın.','Kontrol tutanağının numarasını arayın; doğru başlık ve hedef numarayı seçin.','Atıfta bulunur veya kurumun ilişki anlamına uygun türü seçin. İçerir seçimini sırf ilk seçenek olduğu için bırakmayın.','İlişki ekle ile kaydedin. Listeden hedef başlığını açıp doğru kaydı doğrulayın.','Yanlış bağ kurulduysa yalnız ilişkiyi kaldırın; dosyaları silmeyin.'],
     'Raporu okuyan yetkili ilgili tutanağa kolay geçebilir. İki dosya ayrı kayıt ve izinleriyle korunur.',
     'Hedef yoksa yeni kopya oluşturmayın; erişim, durum ve numarayı kontrol edin. İlişki, gizli tutanağı yetkisiz kişiye açmaz.'),
    ('İK sorumlusunun izin süresinde vekalet',
     'Sorumlunun devredilebilir rolü ve vekil kişinin aktif hesabı var. Kurum geçici görevi onaylamış.',
     ['Sorumlu Ayarlar > Rollerim ve vekalet bölümünü açar; devredeceği rolü kontrol eder.','Vekili ve uygun birimi seçer. Başlangıç ve bitişi izin dönemine göre girer.','Gerekçeyi açık yazar ve vekaleti kaydeder. Verilen vekalet listesinde doğru kişiyi ve tarihleri doğrular.','Vekil kendi hesabıyla uygun görevi yapar; başka kişinin parolasını kullanmaz. Belge ve gizlilik kuralları yine uygulanır.','Dönem bittiğinde geçerliliği ve gerekiyorsa iptal durumunu kontrol edin. Kalıcı rol atamasıyla vekaletin açık kalmadığından emin olun.'],
     'Görev kesintiye uğramadan süreli yürür; vekaletli karar gerekli bilgisiyle geçmişte izlenir.',
     'Vekalet ikinci bağımsız saklama onayı oluşturmak için kullanılmaz. Vekil uygun içeriği göremiyorsa kapsam ve gizlilik kontrolü yapılır.'),
    ('Onaylı saklama politikasıyla inceleme',
     'Kurum tür bazlı politikayı gerçekten onaylamış. Eğitim süreleri gerçek belgeye kopyalanmıyor. İnceleme için bağımsız yetkili kişiler mevcut.',
     ['Yönetici uygun tür için politikayı başlangıç, yaklaşım, gün ve farklı onaylayan sayısıyla tanımlar. Yeni kullanım etkinliğini kontrol eder.','Yetkili kişi belgenin Saklama sekmesinde doğru politika sürümünü ve bağlama gerekçesini kaydeder.','Başlangıç ve süre sonu değerlendirmesini kontrol eder. Gerekli tarih eksikse önce doğru tarih ve yeniden bağlama sürecini değerlendirir.','Süre dolduğunda kilit, aktif süreç, alan ve dosya koşulları uygunsa inceleme adayı oluşur. Bu bir silme kararı değildir.','Talep açılır; talep sahibi dışındaki gerekli farklı kişiler belge ve koşulları kontrol edip karar verir.','Karar ve inceleme kanıtı korunur. Bu sürümde fiziksel dosya imhası yapılmadığını sonuçta açıkça not edin.'],
     'Politika ve inceleme kararları belgeli şekilde izlenir; dosyalar korunur.',
     'Kurum politikası henüz yoksa bu senaryoyu gerçek veride tamamlamayın. Örnek 365 gün hukuki veya kurumsal süre önerisi değildir.'),
    ('Normal alan dosyalarını ZIP ile alma',
     'Uygun arşiv izni, açık alan ve etkin platform politikası var. İçerik normal dosyalardır; tam DMS yedeği istenmiyor.',
     ['Alan Ayarlarında doğru alan adını kontrol edin. ZIP/arşiv başlatma aracını açın.','İşin oluşturulduğunu doğrulayın; Arşivler listesine geçin.','Yenile ile Kuyrukta ve İşleniyor aşamalarını izleyin. Başarısızsa mesajı okuyun; aynı işi çok kez başlatmayın.','Tamamlandı olduğunda yetki ve süre uygunsa indirin. Paketi açıp beklenen normal dosyaların bulunduğunu kontrol edin.','İndirilmiş kopyayı kurumun güvenli saklama alanında tutun. ZIPyi belge onayı veya tam sunucu geri dönüş yedeği olarak sunmayın.'],
     'Normal alan içeriği taşınabilir bir paket halinde alınır; kaynak dosyaları kendiliğinden silinmez.',
     'Yönetilen belge sürümleri ve veritabanı süreç kanıtları için bu paketin yeterli olduğunu varsaymayın. Tam sistem yedeği operasyon ekibinin ayrı sürecidir.')]
    for i,(title,pre,items,result,error) in enumerate(scenarios,1):
        heading(f'12 {i} {title}',2,f'Scenario{i}',True)
        p(pre,boldlead='Başlamadan önce');steps(items)
        p(result,boldlead='Sonuç kontrolü');p(error,boldlead='Sorun olursa')
        go('İlgili ekran işlemlerine dön','Section4')

    section(13,'Hızlı başlangıç rehberi')
    heading('13 1 İlk giriş ve ilk belge',2,'Quick1')
    p('Günlük çalışan için tek sayfalık başlangıç. Ayrıntı gerektiğinde ilgili ekranın açıklamasına geçin.')
    steps(['Kurum adresini açın ve kendi hesabınızla giriş yapın. ERP hesabında kurumun FileHub kısayolunu kullanın. Sağ üstte adınızı doğrulayın.','Dosya saklamak için Ortak Alanlar; numara, sürüm ve onay için Belge Merkezi; gelen belgeyi sınıflandırmak için Belge Kabul seçin.','Yeni belge gerekiyorsa Belge Yükle açın. Doğru hedef alanı ve dosyayı seçin. Başlık ve katalog türünü belirleyin.','Yıldızlı ek alanları doldurun. Numara boşsa kurum şeması üretir; elle veriliyorsa politika ve gerekçeye uyun. Gizlilik ve erişimi gözden geçirin.','Yükle ve işle. Kayıt oluşup dosya işlenince asıl içerikle bilgileri karşılaştırın.','Gerekiyorsa İncelemeye gönder / Onaya gönder. İşlemden sonra durum ve geçmişi kontrol edin.'])
    p('Düzeltme mevcut belgeye aitse yeni bağımsız kayıt yerine yeni sürüm düşünün. Onaylı içerikte önce revizyon açın. Belgeyi bulamıyorsanız filtreleri temizleyin; başka kişinin hesabını kullanmayın.',boldlead='Hatırlatma')
    go('Yükleme ekranının ayrıntıları','Section4');go('Formdaki her alanın anlamı','Section5')
    heading('13 2 Görev inceleme ve Belge Kabul',2,'Quick2',True)
    steps(['Bana atananlar veya bildirimden ilgili kaydı açın. Belge numarası, aşama ve güncel sürümü kontrol edin.','Asıl dosyayı okuyun. Metin çıkarımı varsa kritik sayıları dosyadan doğrulayın.','Gerekirse Görüşler bölümünde somut açıklama kaydedin. Görüş tek başına onay değildir.','Akışa göre Havale et, Kontrol edildi veya Onayla kullanın. Eksik için gerekçeli İade et; ret için Reddet ayrı kararlardır.','Belge Kabulde türü ve hedefi doğrulayan yetkiliyseniz yönlendirme işlemini tamamlayın. Yalnız belge erişiminiz varsa ilgili kaydı okuyun; genel kabul araçları size açık olmayabilir.','Sonuçta durum, görevli, hedef ve karar geçmişinin doğru olduğunu kontrol edin.'])
    p('Görev ataması görüntüleme izni değildir. Düğme yoksa rol, aşama, gizlilik, kilit ve görev ayrılığını kontrol ettirin. Sorunu çözmek için bütün kabul alanını Şirket içi yapmayın.',boldlead='Hatırlatma')
    go('Durumları karşılaştır','Section7');go('Sorun çözüm tablosunu aç','Section9')
    heading('13 3 Alan sahibi ve yönetici için başlangıç',2,'Quick3',True)
    steps(['Alan sahibi: Özel / Şirket içi seçimini içeriğin erişim ihtiyacına göre yapın. İK kişisel evrakını geniş alana koymayın.','Yalnız okuyacak kişiye düşük alan rolü; yalnız bir belge için uygun belgeye özel izin verin. Gereksiz düzenleme/onay seçmeyin.','Yönetici: kullanıcı, birim ve belge rolü tanımlarını doğru sırayla hazırlayın. Rolün izin kapsamını ve gizlilik seviyesini kontrol edin.','Belge türü ve zorunlu dinamik alanları katalogda tanımlayın. Kod şemasını örnek dosya ile doğrulayın; eski kayıt kimliklerini koruyun.','İş akışını uygun tür/birimde test edin. Hazırlayan, inceleyen ve nihai onaylayan görevlerini ayırın.','Saklama politikası gerçek kurum kararıysa tanımlayın; eğitim süresini gerçek belgelere uygulamayın. Bu sürüm fiziksel imha yapmaz.','Devre dışı bırakma, güvenli sil, sahiplik devri ve dış paylaşımda sonucu okuyup doğrulayın. Sistemdeki her uyarıyı ayar yükselterek çözmeyin.'])
    p('Günlük kapanış: yarım yükleme, işleme hatası, gecikmiş görev, açık dış paylaşım ve süresi biten erişimleri gözden geçirin. Teknik servis sorununu Sistem Durumunda kontrol edip operasyon ekibine iletin.')
    go('Yönetim ekranlarına dön','Section4')

    section(14,'Terimler sözlüğü')
    table(['Terim','Sade açıklama'],[
    ('Belge kaydı','Dosyayla birlikte başlık, numara, tür, erişim ve süreç geçmişini tutan kayıt.'),('Dosya','Bilgisayarınızdaki veya sunucudaki gerçek PDF, Word, metin veya görsel içerik.'),('Ortak alan','Aynı çalışma ve erişim düzenine sahip içeriklerin saklandığı alan.'),('Özel alan','Normal dosyalara sahip ve tanımlı üyelerle sınırlı erişim.'),('Şirket içi','Normal dosyaları aktif şirket kullanıcılarına açabilen alan görünürlüğü; internet paylaşımı değildir.'),('Kişisel alan','Kullanıcının kendisine ait çalışma alanı; başka departman üyeliği kişisel alanı açmaz.'),('Belge Merkezi','Erişebildiğiniz belge kayıtlarının birleşik yönetim ekranı.'),('Belge Kabul','Gelen dosyanın tür ve hedefi doğrulanana kadar işlendiği kabul süreci.'),('DMS','Doküman Yönetim Sistemi: dosyayı kayıt, sürüm, erişim ve iş akışıyla yönetme düzeni.'),('ERP','Kurumun diğer iş süreçlerini yöneten sistem; FileHub kısayoluyla giriş sağlayabilir.'),('Nextcloud','Dosyaların sunucuda saklanmasında kullanılan depolama hizmeti. Kullanıcıdan servis parolası istenmez.'),('OCR','Taranmış sayfadaki yazıyı aranabilir metne çevirme. Asıl dosyanın doğruluğunu garanti etmez.'),('Meta veri','Dosyanın dışında kayıtta tutulan başlık, tür ve tarih gibi tanımlayıcı bilgi.'),('Dinamik alan','Belge türüne göre açılan ek bilgi kutusu; örneğin Hat kesimi.'),('Şema','Bir türün alanlarının veya kod parçalarının sürümlü tanımı.'),('Belge türü','Belgenin kurumdaki sınıfı; dosya uzantısıyla aynı şey değildir.'),('Ana kod / alt kod','Numara içindeki kurum sınıfı ve onu ayrıntılandıran parçalar. Klasör veya izin değildir.'),('Sıra sayacı','Yeni numarada artan sayıyı üreten düzen.'),('Dosya sürümü','Aynı kayda yüklenen belirli dosya kopyası. Eski kopyalar geçmişte kalır.'),('Revizyon','Onaylı içeriği değiştirmek için yeni çalışma ve tekrar onay süreci.'),('Güncel sürüm','Üzerinde en son çalışılan dosya; mutlaka onaylı değildir.'),('Onaylı sürüm','Kurumsal kararın verildiği dosya sürümü.'),('Yayın tarihi','Onay/yayın bilgisinin kayıt tarihi; kendiliğinden herkese erişim vermez.'),('Havale','İş akışında sonraki aşamaya iletme; departmana taşıma ile aynı değildir.'),('Görev atama','Belge üzerinde çalışacak kişiyi belirleme. Görüntüleme izni oluşturmaz.'),('Rol','Belirli iş için seçilmiş izinlerin adı ve kapsamı.'),('İzin','Görüntüleme, indirme, düzenleme veya onay gibi ayrı işlem hakkı.'),('Kapsam','İznin hangi belgelerde geçerli olduğu: kendi, atanan, ekip, birim, birimler veya kurum geneli.'),('Gizlilik seviyesi','Belgenin hassasiyet sınıfı. Alan görünürlüğü ile birlikte düşünülür.'),('Gizlilik yetkisi','Kullanıcının karşılayabildiği seviye; diğer izin şartları da geçerlidir.'),('Belgeye özel erişim','Tek kayda yönelik ek kullanıcı izni; tüm ortak alan üyeliği değildir.'),('İstisna','Standart role ek verilen izin veya açık ret kuralı.'),('Vekalet','Tanımlı rolün belirli tarihler arasında uygun başka kişiye devri.'),('Görev ayrılığı','Hazırlayan ile nihai karar verenin ayrılmasını sağlayan kural.'),('Denetim izi / log','Kim, ne zaman, hangi işlem ve sonuçla çalıştı bilgisinin kaydı. Serbest not değildir.'),('SHA-256 dosya özeti','Dosya içeriğini karşılaştırmak için hesaplanan teknik değer. Elektronik imza değildir.'),('Saklama politikası','Tür bazlı koruma süresi, başlangıç ve inceleme kuralları.'),('Saklama kilidi','Kayıt için ayrıca koruma gerektiğini belirten engel.'),('İmha incelemesi','Koşulları uygun kaydın farklı kişilerin kararıyla değerlendirilmesi; bu sürümde fiziksel silme yoktur.'),('ZIP arşivi','Normal dosyaları tek indirilebilir pakette toplama; tam sistem yedeği değildir.'),('Kayıt arşivi','Arşiv/iptal durumundaki belge kayıtlarının görünümü.'),('Kota','İçerik için ayrılmış kapasite. Alan ve kullanıcı sınırları ayrıdır.'),('MiB / GiB','Bilgisayarda dosya boyutunun ölçü birimleri. MiB daha küçük, GiB daha büyüktür; yaklaşık 1024 MiB bir GiBdir.'),('JSON / CSV','Bilgilerin başka araçlara aktarılabildiği dosya biçimleri. JSON envanter; CSV tablo gibi okunabilir.'),('Salt okunur','Bilgiyi görebildiğiniz ama değiştiremediğiniz kullanım.'),('Mükerrer kayıt','Aynı işi veya belgeyi yanlışlıkla ikinci kez kaydetme.')])
    p('Doküman, 6 Ekim 2026 tarihli uygulama ekranları ve kaynak davranışı temel alınarak hazırlanmıştır. Görseller ayrı yerel eğitim ortamındaki kurgusal kayıtlardır. Kurumun belge türleri, rolleri, kodları ve politika süreleri farklı olabilir. Servis kurulumu, sunucu parolaları, yedekten geri dönüş ve canlı sistem müdahalesi bu kullanıcı eğitiminin kapsamı değildir.')
    go('İçindekilere dön','Contents')
