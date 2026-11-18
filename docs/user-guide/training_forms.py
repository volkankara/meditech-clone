"""Field-by-field training content, verified against the application forms."""
FORMS = []
def add(title, intro, fields, dependency, save):
    FORMS.append(dict(title=title,intro=intro,fields=fields,dependency=dependency,save=save))

add('Giriş parola değişimi ve doğrulama','Bu alanlar sizin kimliğinizi doğrular. Başka çalışanın parolasını kullanmayın.',[
('E-posta veya Kullanıcı Adı','Zorunlu','Kendi hesap adınızı veya kayıtlı e-postanızı yazın. Örnek kullanıcı adı: elif.yilmaz. En az 2 karakter.'),
('Şifre','Zorunlu','Mevcut parolanız. Giriş alanı en az 8 karakter kabul eder; yeni parola için daha güçlü kural uygulanır.'),
('Beni hatırla','İsteğe bağlı','Ortak veya başkasına ait bilgisayarda işaretlemeyin. Bu seçenek yetkilerinizi artırmaz.'),
('Sıfırlama kodu','Koşullu','Yöneticiden aldığınız tek kullanımlık kodu eksiksiz girin. 32–200 karakter. Kod, parola ve ekran görüntüsünü birlikte paylaşmayın.'),
('Geçici / mevcut parola','Koşullu','İlk girişte geçici parolanız; hassas işlem doğrulamasında kendi güncel parolanız istenir. 8–256 karakter.'),
('Yeni parola','Koşullu','12–256 karakter; büyük harf, küçük harf, rakam ve özel karakter gerekir. Örnek parola bu dokümanda verilmez; size özel bir parola seçin.'),
('Yeni parola tekrar','Koşullu','Yeni parolayla tamamen aynı olmalıdır. Başta veya sonda yanlış boşluk olmadığını kontrol edin.')],
'Yerel parola sıfırlama ERP tarafından yönetilen hesaba uygulanmaz. Hassas işlem doğrulaması ayrı bir ikinci kullanıcıyla giriş yapmak değildir; kısa süreli taze kimlik doğrulamasıdır.',
'Giriş Yap, Parolayı Değiştir ve Devam Et veya ilgili doğrulama düğmesini kullanın. Ana ekranın açıldığını ve adınızın doğru olduğunu kontrol edin.')

add('Ortak alan oluşturma ve düzenleme','Alan sahibi, alanın amacını ve kimlerin erişeceğini belirler. Alan kotası dosya başına boyut değildir.',[
('Alan adı','Zorunlu','2–120 karakter. Örnek: Teknik Ofis çalışma belgeleri. Birbirine benzeyen belirsiz adlardan kaçının.'),
('Açıklama','İsteğe bağlı','En çok 500 karakter. Örnek: Hat A ölçüm ve kontrol kayıtlarının çalışma alanı.'),
('Görünürlük','Zorunlu seçim','Özel: sahip ve üyeler. Şirket içi: aktif şirket kullanıcıları normal dosyaları görebilir ve indirebilir. İK kişisel belgelerinde Özel seçin.'),
('Kota (GB)','Zorunlu','Oluşturma formunda 1–100; düzenleme formunda 1–50, tam sayı. Örnek: 2. Hesabın kalan kota ve alan sayısı sınırı ayrıca denetlenir.')],
'Kota kullanılan miktarın altına indirilemez. Dosya aktarımı veya kurtarma sürerken kota değişikliği engellenebilir. Görünürlüğü Şirket içi yapmak normal dosya erişimini genişletir; belge gizlilik kontrolleri ayrıca uygulanır.',
'Oluştur veya alan ayarlarının kaydetme düğmesine basın. Kartın etkinleşmesini bekleyin. Kurulum hatası varsa yeniden deneme yolunu kullanın; aynı alanı tekrar tekrar oluşturmayın.')

add('Klasör adı dosya adı ve dosya seçimi','Normal dosya işleri Ortak Alanlar içindeki Dosyalar sekmesindedir.',[
('Klasör adı','Zorunlu','1–255 karakter. Örnek: Saha ölçümleri. Yol ayırıcıları veya başka klasörün tam yolunu değil, tek klasör adını girin.'),
('Yeni dosya adı','Zorunlu','1–255 karakter. Örnek: Hat-A-olcum-06-Ekim.pdf. Uzantıyı değiştirmek dosya türünü dönüştürmez.'),
('Dosya seçimi','Zorunlu','Bilgisayarınızdan gerçek dosyayı seçin. Normal dosya yükleme sınırı sistem ayarına bağlıdır; belge yüklemenin ayrıca 20 MiB sınırı vardır.')],
'Klasör açıkken yapılan yükleme o klasöre gider. Aynı ad varsa çakışma uyarısını okuyun. Belge Merkezi tarafından yönetilen dosyayı sıradan dosya düzenleme yoluyla değiştirerek sürüm geçmişini atlamayın.',
'Klasör için Oluştur; ad değişimi için ilgili kaydetme düğmesini kullanın. Yüklemede ilerleme listesinden tamamlandığını doğrulayın. Listede doğru klasör ve dosya adını kontrol edin.')

add('Alan üyeliği ve sahiplik devri','Üye Ekle formu alan sahibi içindir. Sahiplik devri ayrı ve daha güçlü bir işlemdir.',[
('Kullanıcı','Zorunlu','Listeden doğru kişiyi seçin. Aynı adlı iki kişi varsa kullanıcı adı veya e-postasını kontrol edin.'),
('Rol','Zorunlu seçim','Görüntüleyici, Katkıcı, Editör, Onaylayan veya İçerik yöneticisi. Varsayılan Görüntüleyici yalnız okuma ihtiyacı için uygundur.'),
('Yeni alan sahibi','Koşullu','Alan Ayarları içindeki devir aracında yeni sahibi seçin. Bu işlem yalnız içerik rolünü değil alanın yönetimini değiştirir.')],
'Üyelik tek başına gizli belge yetkisini aşmaz. İçerik yöneticisi alan sahibi değildir. Üyeyi kaldırmak başka geçerli belge rolünü veya belgeye özel izni otomatik kaldırmaz.',
'Üye Ekle işlemini tamamlayın; üyeler tablosunda kişi ve rolünü kontrol edin. Devirde onay metnini okuyun; yeni sahipte kalan alan ve kota sınırları da uygulanır.')

add('Dış paylaşım bağlantısı','Bağlantıyı alan kişiler FileHub hesabı olmadan izin verilen içeriğe erişebilir. Bu nedenle dış paylaşım ayrı bir karardır.',[
('Parola','İsteğe bağlı','Doldurursanız 10–128 karakter. Parolayı bağlantıyla aynı açık mesajda göndermeyin.'),
('Bitiş tarihi','İsteğe bağlı','Bugünden önce bir gün seçmeyin. Örnek: kurumun teslim için belirlediği son gün.'),
('İndirmeye izin ver','Seçim','Varsayılan açıktır. Alıcının dosyayı cihazına almasına izin verir.'),
('Yüklemeye izin ver','Seçim','Varsayılan kapalıdır. Açılırsa dış alıcı dosya gönderebilir; yalnız gerçek ihtiyaca göre açın.')],
'Dış paylaşım sistemde kapalıysa form kullanılamaz. Alanın görünürlüğü ile dış bağlantı aynı şey değildir. Formun kapsadığı alan/klasörü mutlaka kontrol edin; hassas dosyalar bulunan geniş bir kökü paylaşmayın.',
'Bağlantı Oluştur düğmesiyle tamamlayın. Gösterilen bağlantıyı güvenli şekilde alın. İş bitince paylaşımlar listesinden iptal edin. İptal, önceden indirilmiş dış kopyaları geri toplamaz.')

add('Belge yükleme ortak alanlar ve kimlik bilgileri','Belge Yükle penceresinde bir dosya ve onun kayıt bilgileri birlikte gönderilir. Yeni yükleme formunda Proje alanı bulunmaz.',[
('Ortak alan','Zorunlu','Yükleme yetkiniz olan hedef alanı seçin. Örnek: Demiryolu Teknik Ofis. Yalnız görüntüleme yetkiniz olan alan listede bulunmayabilir.'),
('Dosya','Zorunlu','Tek dosya; en çok 20 MiB. Desteklenen PDF, metin, görsel veya Office türünü kullanın. Dosyanın uzantısını değiştirerek kontrolü aşmaya çalışmayın.'),
('Belge başlığı','Zorunlu','En çok 250 karakter. Örnek: Hat kesimi A saha ölçüm raporu. Dosya adıyla aynı olmak zorunda değildir.'),
('Belge türü','Zorunlu','Arama kutusuna yazıp katalogdaki seçeneğe tıklayın. Örnek: Hat ölçüm raporu. Kutuda metin görünmesi tek başına seçim değildir.'),
('Belge numarası','İsteğe bağlı','En çok 80 karakter. Boşsa geçerli kod şemasından üretilir. Örnek TO-2026-001 yalnız bu eğitim kodudur; gerçek kayıtta kurum şemasını kullanın.'),
('Kod departmanı','Koşullu','Kod şemasında departman segmenti varsa tanımlı departmanı seçin. Otomatik numara için gerekebilir; bu seçim alan erişimi vermez.'),
('Manuel numara gerekçesi','Koşullu','Politika istiyorsa elle numara girmenin nedenini yazın. En çok 1000 karakter. Örnek: Önceden verilmiş teknik kayıt numarası korunuyor.'),
('Firma / ilgili taraf','İsteğe bağlı','En çok 250 karakter. Belgeyle ilgili kurum veya taraf adı; teknik yazının göndericisi olabilir.'),
('Belge tarihi','İsteğe bağlı','Belgenin üzerindeki tarih. Yükleme günüyle aynı olmak zorunda değildir. Örnek: 06.10.2026.'),
('Son geçerlilik tarihi','İsteğe bağlı','İçeriğin geçerli kabul edildiği son gün. Saklama süresinin sonu veya dosyanın silinme tarihi değildir.'),
('Gizlilik seviyesi','Zorunlu seçim','Genel, Birim içi, Kısıtlı, Gizli, Çok gizli. Varsayılan Birim içi. İK kişisel evrakı için erişim ve seviye birlikte değerlendirilir.'),
('Etiketler','İsteğe bağlı','En çok 500 karakter, virgülle ayırın. Örnek: hat-a, ölçüm, ekim-2026. Aynı kavram için ortak yazım kullanın.'),
('Açıklama','İsteğe bağlı','En çok 4000 karakter. Örnek: Hat A saha ölçümü; kontrol listesiyle birlikte incelenecek.')],
'Tür seçilince türe ait ek alanlar açılır. Kod şeması manuel numarayı yasaklayabilir veya yalnız yöneticiye açabilir. Dosya metninden öneri çıkarsa doğrulayın; öneri karar değildir. Kod, alan ve gizlilik birbirinin yerine geçmez.',
'Yükle ve işle düğmesine bir kez basın. Kayıt oluştuktan sonra dosya işleme durumunu bekleyin. Önizleme, alan, tür, numara ve ek alanları kontrol edin; yükleme onay değildir.')

add('Dinamik alanlara bilgi girme','Bu alanların adı ve zorunluluğu belge türünün tanımına göre değişir. Aşağıdaki örnekler eğitim türüne aittir.',[
('Hat kesimi','Örnekte zorunlu','Metin. Örnek: Hat kesimi A. Eğitim şemasında en çok 100 karakter. Gerçek alanın izin verilen uzunluğunu okuyun.'),
('Kilometre bilgisi','Örnekte zorunlu','Metin. Örnek: 12+450. İşaretli kilometre formatı sayısal alan değildir; kurumun yazım kuralını kullanın.'),
('Ölçüm tarihi','Örnekte zorunlu','Geçerli takvim günü. Örnek: 06.10.2026. Belge tarihi ile ölçüm tarihi farklı olabilir.'),
('Metin / Uzun metin','Şemaya bağlı','Kısa açıklama veya uzun not. Yönetici üst uzunluğu tanımlar. Gereksiz kişisel veri eklemeyin.'),
('Sayı','Şemaya bağlı','Yalnız sayısal değer; varsa alt ve üst sınıra uyun. Birimi ayrı açıklamadan anlayın; sayı alanına “125 metre” yazmayın.'),
('Tarih','Şemaya bağlı','Takvimden gerçek gün seçin. Metin açıklaması yazılamaz.'),
('Tek seçim','Şemaya bağlı','Tanımlı listeden bir değer seçin. Örnek disiplin: Ray işleri; yalnız kurum kataloğunda varsa.'),
('Çoklu seçim','Şemaya bağlı','Listeden birden fazla değer seçilebilir. Masaüstünde Ctrl veya macOS Command ile seçim yapılabilir; seçili değerleri gözden geçirin.'),
('Evet / Hayır','Şemaya bağlı','Evet, Hayır veya izin verilen boş seçim. Zorunluysa boş bırakmayın; Hayır geçerli bir yanıttır.')],
'Türü değiştirmek alan listesini değiştirebilir. Eski şema sürümündeki kayıt kendi tanımına bağlı kalabilir. Hassas alan işareti denetim izinde değeri gizler; belge erişim kuralının yerine geçmez.',
'Yeni belgede Yükle ve işle; mevcut kayıtta Bilgileri kaydet. Kaydın ayrıntısını tekrar açıp değerleri karşılaştırın. Onaylı belgeyi değiştirmek gerekiyorsa önce revizyon sürecini kullanın.')

add('Belge bilgilerini güncelleme','Belge detayının Belge bilgileri sekmesi aynı ortak alanları düzenler. Bu işlem dosya içindeki yazıyı değiştirmez.',[
('Başlık tür tarihler gizlilik etiket açıklama','Duruma bağlı','Önceki iki formdaki anlam ve sınırlamalar geçerlidir. Dosya içeriğiyle çelişen bilgi yazmayın.'),
('Proje','İsteğe bağlı / eski kayıt','En çok 250 karakter. Eski kayıtta tutulan bilgi için görülebilir. Yeni yükleme formuna Proje alanı eklendiği anlamına gelmez.'),
('Saklama kilidi','Yetkiye bağlı','Yetkili alan sahibi kilidi koyabilir veya kaldırabilir. Hukuki ya da kurumsal koruma gerektiren kaydı işaretler; işlem gerekçesini kurum sürecine göre kaydedin.')],
'Durum ve düzenleme izni alanları kilitleyebilir. Belge numarası güncellemesi kod politikasına bağlıdır. Güncel şema seçimi eski belgeyi düşünmeden dönüştürmek için kullanılmamalıdır.',
'Bilgileri kaydet düğmesine basın. Kaydın güncellendiğini ve geçmişteki işlemi kontrol edin. Başka kullanıcı değiştirdiyse güncel kaydı yeniden açın; eski formu zorla göndermeyin.')

add('Belge arama ve gelişmiş filtreler','Arama yalnız erişebildiğiniz kayıtlar içindedir. Birden fazla filtre birlikte uygulanır.',[
('Üst arama','İsteğe bağlı','Başlık, numara veya işlenmiş içerikteki belirgin kelime. Örnek: TO-2026-001 veya hat kesimi.'),
('Ortak alan belge türü durum','İsteğe bağlı','Listeden seçin. Kayıt arşivi görünümünü ayrıca kontrol edin; arşivli belge normal görünümde olmayabilir.'),
('Belge sahibi / Departman','İsteğe bağlı','En çok 250 karakter. Kimin kaydı veya hangi departmanın kaydı olduğunu daraltır.'),
('Proje filtresi / Firma filtresi','İsteğe bağlı','En çok 250 karakter. Proje eski kayıt bilgisinde arama içindir. Firma ilgili tarafı daraltır.'),
('Etiket filtresi','İsteğe bağlı','En çok 250 karakter. Kurumun kullandığı tutarlı etiket yazımını kullanın.'),
('Belge tarih başlangıcı ve bitişi','İsteğe bağlı','Belgenin tarih aralığı. Başlangıç bitişten sonra olmamalıdır.'),
('Geçerlilik başlangıcı ve bitişi','İsteğe bağlı','Son geçerlilik tarihine göre aralık. Yükleme tarihi veya saklama süresiyle karıştırmayın.'),
('Gizlilik filtresi','İsteğe bağlı','Seçili seviyeyi arar; olmayan yetkiyi vermez.'),
('Türe bağlı ek alan filtreleri','Koşullu','Önce belge türünü seçin. Değerler ilgili şema üzerinde tam eşleşme içindir. Örnek Hat kesimi A ile Hat A farklı olabilir.')],
'Boş filtre değeri “boş alanlı bütün belgeleri bul” demek değildir; o koşulu uygulamaz. Gelişmiş filtreleri temizlemek diğer görünüm ve temel filtrelerin tümünü kaldırmayabilir.',
'Gelişmiş alanlardan sonra Filtreleri uygula kullanın. Sonuç azsa önce bir filtreyi kaldırın. Envanteri indir görebildiğiniz belgelerin listesini PDF tablo olarak verir; dosyaların toplu indirilmesi veya ZIP değildir.')

add('Karar gerekçesi yeni sürüm ve görev','Belge üstündeki eylemler yalnız izin ve durum uygunken görünür.',[
('Karar / değişiklik gerekçesi','İşleme bağlı','İade, ret ve iptal için boş bırakmayın; en çok 1000 karakter. Örnek: Ölçüm tarihi dosyada eksik; ikinci sayfaya eklenmeli. Revizyon gerekçesini isteğe bağlı olsa da anlamlı yazın.'),
('Yeni sürüm dosyası','Zorunlu','Yeni sürüm penceresinde tek desteklenen dosya, en çok 20 MiB. Aynı kayıt altında korunur; eski sürüm silinmez.'),
('Görevi üstlenecek kişi','Atamada zorunlu','Belgeyi görebilen uygun adayı seçin. Havale işleminde kişi seçimi isteğe bağlı olabilir.'),
('Görev / havale açıklaması','İsteğe bağlı','En çok 1000 karakter. Örnek: Hat A kilometre değerlerini saha tutanağıyla karşılaştırın.'),
('Hedef departman alanı','Yönlendirmede zorunlu','Etkin ve açık hedefi seçin. Hedefteki erişim ve iş akışı kuralları uygulanır.'),
('Yönlendirme gerekçesi','Zorunlu','En çok 1000 karakter. Örnek: Saha ölçüm kaydı Teknik Ofisin sorumluluğundadır.')],
'Görev atama erişim izni değildir. Havale sonraki iş akışı adımına geçiştir. Departmana yönlendirme ise alan değişimidir; görevli ve akış adımı sıfırlanıp taslak olarak başlar. Bu işlemleri birbirinin yerine kullanmayın.',
'İlgili eylemin onay düğmesiyle tamamlayın. Durum etiketini, görevliyi, alanı ve Onay geçmişi kaydını kontrol edin. Dosya işleme bitmeden tekrar onaya göndermeyin.')

add('Not görüş ve belge ilişkisi','Görüşler insan değerlendirmesini; İlişkiler kayıtların bağlantısını tutar.',[
('Not','Zorunlu','En çok 4000 karakter. Örnek: İkinci sayfadaki kilometre değeri saha tutanağıyla uyumlu.'),
('Resmi görüş olarak kaydet','Yetkiye bağlı','İnceleme yetkisi olan kullanıcı resmi görüş seçebilir. Bu seçenek nihai onay değildir.'),
('İlişkilendirilecek belgeyi ara','Zorunlu','Başlık veya numaradan 2–100 karakter. Örnek: Hat A kontrol tutanağı.'),
('Hedef belge','Zorunlu','Arama sonucundan doğru kayıt numarasını seçin.'),
('İlişki türü','Zorunlu','İçerir, Atıfta bulunur, Yerine geçer veya İlgili belgedir. Başlangıç İçerir olabilir; amacınıza göre değiştirin.')],
'Not eklemek dosyayı veya belge durumunu değiştirmez. İlişki iki kayıt için gereken yetkileri ve uygun durumları ister; kendine ilişki ve hiyerarşik döngü engellenir. İlişki yeni erişim hakkı vermez.',
'Not ekle / Görüş bildir veya İlişki ekle düğmesini kullanın. Listede kişiyi, zamanı, hedef numarayı ve ilişki yönünü kontrol edin. Yanlış ilişkiyi yetkiniz varsa kaldırın.')

add('Belgeye özel erişim verme','Belge detayının Erişim sekmesi tek kaydı kontrollü açar; bütün ortak alanı açmaz.',[
('Kullanıcı','Zorunlu','Doğru aktif kişiyi seçin. Örnek: Elif Yılmaz.'),
('İzinler','En az biri','Görüntüleme, indirme, yorum, düzenleme, inceleme veya onay. Yalnız gerçekten gerekli işlemleri seçin; dosya içeriğini açmak için indirme izni de gerekebilir.'),
('Gizlilik yetkisi','Zorunlu seçim','Formda Birim içi ile Çok gizli arasındaki seviyeler. Belge seviyesini karşılayacak en düşük uygun seviyeyi seçin.'),
('Bitiş tarihi','İsteğe bağlı','Geçici inceleme için son gün seçin. Örnek: görev bitiş tarihi.'),
('Gerekçe','İsteğe bağlı','En çok 500 karakter. Örnek: Yalnız gelen saha notunu incelemesi için.')],
'Belge izni açık ret, gizli belge görüntüleme şartı, görev ayrılığı veya işlem durumunu ortadan kaldırmaz. Erişim kaldırılınca başka rol veya üyelik üzerinden erişim sürebilir.',
'İzni kaydedin; kullanıcı, izinler ve son tarihi listede doğrulayın. Kabul alanı üyesi olmayan kullanıcı için sınırlı belge görünümünü kendi hesabıyla kontrol ettirin; parolasını istemeyin.')

add('Belge Kabul yükleme yönlendirme ve kurallar','Bu araçlar kabul alanında yetkili kullanıcıya açıktır. Yalnız belge erişimi olan kişi yönetim araçlarını görmez.',[
('Departman adları','İlk kurulumda zorunlu','Yönetici için virgülle ayrılmış liste, en çok 1500 karakter. Örnek: İnsan Kaynakları, Demiryolu Teknik Ofis. Mevcut alanları kontrol etmeden kurulum tekrarlamayın.'),
('Departman alan kotası','Kurulumda zorunlu','Her alan için 1–100 GB. Kabul ve departman alanlarının toplamı hesap sınırına tabidir.'),
('Belge kabul dosyası','Zorunlu','Doğrudan dosya seçimi yüklemeyi başlatır. Desteklenen dosya ve boyut kuralına uyun.'),
('Doğrulanan belge türü','Yönlendirmede zorunlu','Sistem önerisiyle yetinmeden asıl dosyaya bakıp katalogdan doğru türü seçin.'),
('Hedef alan','Yönlendirmede zorunlu','Yazma/yükleme yetkinize uygun hedef departmanı seçin. Örnek: Demiryolu Teknik Ofis.'),
('Yönlendirme kuralı belge türü','Kuralda zorunlu','Bir türü bir hedefle eşleyin. Her belgede aynı hedef uygun olmayabilir.'),
('Otomatik yönlendirme','Seçim','Yalnız güvenle otomatik ilerletilebilecek türlerde kullanın. Düşük güven, hassas içerik veya belirsizlik manuel kontrol bırakabilir.'),
('Gmail otomatik kontrol','Servise bağlı','Bu ekran açıkken dakikalık kontrol seçeneğidir. Canlı profilde Gmail kapalıdır; seçim bu servisi tek başına kurmaz.')],
'Tür ve belge bilgileriyle yükle ayrıntılı kayıt içindir; doğrudan dosya seçimi farklı bir kısa yoldur. Metin çıkarımı ve sınıflandırma onay değildir. Yönlendirilen kayıt kabul listesinden düşüp hedefte görünür.',
'Türü doğrula ve yönlendir ile tamamlayın; hedef alanda aynı kayıt numarasını bulun. Kural değiştirirken kaydetme işlemini uygulayın. Kapalı Gmail bağlantısını kullanmak için kişisel anahtar girmeyin.')

add('Belge türü ve alan şeması tanımlama','Yüzlerce tür uzun sabit bir listeyle değil, yönetilen katalog ve arama ile kullanılır.',[
('Yönetilecek tür','Zorunlu seçim','Yeni tür veya mevcut tür. Mevcut türün adı kimlik olduğu için değiştirilemez.'),
('Tür adı','Yeni türde zorunlu','En çok 80 karakter. Örnek: Hat ölçüm raporu. Aynı anlama gelen ayrı yazımları çoğaltmayın.'),
('Yeni belgelerde kullanılabilir','Seçim','Pasif tür yeni yüklemeye kapanır; geçmiş kayıt silinmez. Diğer türünün temel özellikleri korunur.'),
('Alan anahtarı','Zorunlu','En çok 60 karakter; küçük harfle başlar, küçük harf rakam ve alt çizgi içerir. Örnek: hat_kesimi. Ekran başlığı değil kalıcı tanım anahtarıdır.'),
('Alan etiketi','Zorunlu','En çok 120 karakter. Kullanıcının göreceği ad. Örnek: Hat kesimi.'),
('Alan türü','Zorunlu seçim','Metin, Uzun metin, Sayı, Tarih, Tek seçim, Çoklu seçim veya Evet/Hayır.'),
('Zorunlu','Seçim','İşaretlenirse o şemada kullanıcı alanı boş bırakamaz. Gerçekten gerekli bilgiyi zorunlu yapın.'),
('Hassas bilgi','Seçim','Değer denetim izinde gizlenir. Örneğin personele ait özel bilgi. Erişim politikasının yerine geçmez.'),
('Azami uzunluk','Metinde koşullu','1–4000 karakter. Örnek kısa hat adı için 100. Alan türüne uygun sınır seçin.'),
('Alt / üst sayı sınırı','Sayıda isteğe bağlı','En küçük ve en büyük kabul edilen değer. Alt sınır üstten büyük olmamalıdır.'),
('Seçenekler','Seçimde zorunlu','Virgülle ayrılmış değerler. Örnek: Ray işleri, Sinyalizasyon. Aynı seçenek farklı yazımla tekrar etmesin.')],
'Alan türüne göre uzunluk, sayı sınırı veya seçenek kutusu açılır. Alan ekle ve kaldır kaydetmeden önce şemayı düzenler. Kaydetme yeni şema sürümüdür; eski kayıtların tanımını sessizce üzerine yazmaz.',
'Türü ve şemayı kaydet düğmesine basın. Test belgesinde türü arayıp ek alanların doğru açıldığını kontrol edin. Şema değişikliğini gerçek kayıtlara uygulamadan ilgili birimle teyit edin.')

add('Ana kod alt kod ve numara şeması','Ana kod ve alt kod kullanımı, numara parçalarının kurum mantığıyla düzenlenmesidir; ayrı bir dosya klasörü değildir.',[
('Yönetilecek kod şeması','Zorunlu seçim','Yeni veya mevcut şemayı açar. Varsayılan şema tüm yeni türsüz eşlemelerde kullanılabilir.'),
('Şema adı','Yeni şemada zorunlu','En çok 100 karakter. Örnek: Teknik Ofis rapor kodu. Mevcut kimliği değiştirmeyin.'),
('Belge türü','Yeni eşlemede zorunlu','Şemayı kullanacak katalog türü. Örnek: Hat ölçüm raporu.'),
('Ayırıcı','Zorunlu seçim','Tire, eğik çizgi veya nokta. Örnek tire ile TO-2026-001.'),
('Başlangıç sıra değeri','Zorunlu','1–999999999999 arasında tam sayı. Genellikle 1. Mevcut sayaçları yeniden başlatacak şekilde kullanmayın.'),
('Manuel numara politikası','Zorunlu seçim','İzin ver, Yalnız yönetici veya Yasakla. Eğitim örneğinde İzin ver seçilmiştir.'),
('Manuel gerekçe gerekli','Seçim','İşaretliyse elle numara veren kullanıcının gerekçe girmesini ister.'),
('Segment türü','Her parçada zorunlu','Sabit metin, Belge türü, Departman, Yıl veya Sıra. En çok 8 segment; tam bir Sıra segmenti gerekir.'),
('Sabit kod','Sabit metinde zorunlu','1–24 büyük harf rakam veya alt çizgi; örnek TO. Türkçe karakter ve boşluk kullanmayın.'),
('Sıra genişliği','Sıra segmentinde zorunlu','1–12 basamak. Örnek 3 ile 1 değeri 001 olarak görünür.'),
('Eşleme adı / kodu','Tür veya departmanda zorunlu','Ad en çok 80; kod 1–24 büyük harf rakam alt çizgi. Örnek Demiryolu Teknik Ofis → TO. Eşlemeler benzersiz olmalıdır.'),
('Yeni kullanım için etkin','Seçim','Etkinlik yeni numara üretimini etkiler. Kurumsal varsayılanın koruma kısıtları vardır.')],
'TO ana sınıfı, 2026 yıl bilgisi ve 001 sıra alt ayrımı örneğidir. Yıl UTC takvim yılına göre üretilir. Kod departmanı hedef alan veya izin değildir. Segment sırası Yukarı ve Kaldır araçlarıyla düzenlenebilir.',
'Kod şemasını kaydedin. Türün yükleme formunda numarayı boş bırakıp örnek kayıtla üretilen numarayı kontrol edin. Örnek numarayı gerçek kayda aynen yazmak çakışma yaratabilir.')

add('Saklama politikası belgeye bağlama ve inceleme','Kurumun onaylı süreleri henüz belirlenmemişse örnek süreyi gerçek belgelerde kullanmayın. Bu sürüm dosya imha etmez.',[
('Politika adı / belge türü','Zorunlu','Ad 2–120 karakter; tür katalogdan seçilir. Mevcut politika kimliği korunur.'),
('Süre başlangıcı','Zorunlu seçim','Oluşturulma, kabul, yayın veya belge tarihi. Gerekli tarih eksikse süre başlangıcı belirlenemez.'),
('Saklama yaklaşımı','Zorunlu seçim','Süre sonunda inceleme veya Süresiz saklama. İnceleme otomatik silme değildir.'),
('Saklama günü','Süreliyse zorunlu','1–36500 tam gün. Eğitimde 365 gün yalnız anlatım örneğidir; yasal veya kurumsal öneri değildir.'),
('Gerekli farklı onaylayan sayısı','Zorunlu','2–5. Talep sahibinin kendisi bu bağımsız kişilerden sayılmaz.'),
('Yeni bağlama için etkin','Seçim','Yeni politika varsayılan olarak pasiftir. Aynı tür için etkin politika düzenini kontrol edin.'),
('Politika sürümü','Bağlamada zorunlu','Belge türüne uygun etkin sürümü seçin. Eski bağlama sonraki politika değişikliğiyle kendiliğinden değişmez.'),
('Bağlama / inceleme / karar gerekçesi','Zorunlu','3–1000 karakter. Örnek: Kurumun onaylı teknik kayıt politikasına göre bağlandı. Gerçekte onay yoksa bu cümleyi kullanmayın.')],
'Süresiz yaklaşımda gün sayısı kullanılmaz. Kilit, aktif süreç, kapalı alan veya sürenin dolmaması incelemeyi engelleyebilir. Sonradan tarih düzeltmek önceki başlangıcı otomatik güncellemeyebilir; yetkili yeniden bağlamayı değerlendirsin.',
'Politikayı kaydet, ardından belgedeki bağlama işlemini kullanın. Aday raporunda değerlendirmeyi okuyun. İnceleme onaylanmış olsa da belge ve dosyaları fiziksel olarak korunur.')

add('Yeni kullanıcı hesap kotası ve liste filtreleri','Sistem yöneticisi yerel hesapları yönetir. ERP kimliği ve parola kaynağı ayrı tutulur.',[
('Ad Soyad','Zorunlu','2–120 karakter. Örnek: Elif Yılmaz. Görünen ad kimlik doğrulama parolası değildir.'),
('Kullanıcı adı','Zorunlu','2–64; harf, rakam, nokta, alt çizgi ve tire. Örnek: elif.yilmaz. Aynı kişi için gereksiz ikinci hesap açmayın.'),
('E-posta','İsteğe bağlı','Geçerli e-posta biçimi, en çok 254 karakter. Kurumun doğru adresini kullanın.'),
('Geçici parola','Zorunlu','12–256; büyük/küçük harf, rakam ve özel karakter. İlk girişte değiştirilir. Belgeye veya açıklama kutusuna yazmayın.'),
('Sistem rolü','Zorunlu seçim','Kullanıcı veya Sistem yöneticisi. Belgeyi okuyabilmesi için gereksiz yönetici yapmayın.'),
('Kullanıcı kotası','Zorunlu','1–1024 GB. Örnek 20. Oluşturma varsayılanı platform ayarından gelir. Detay ekranından değiştirilebilir.'),
('Rol / Durum filtreleri','İsteğe bağlı','Listede yönetici/kullanıcı ve aktif/devre dışı hesapları daraltır.'),
('Sıralama','Seçim','Ad, en yeni, en eski veya role göre sıralama. Liste sayfaları Önceki ve Sonraki ile gezilir.')],
'Sistem yöneticisi rolü belge gizliliğini otomatik aşmaz. ERP hesabının yerel parola sıfırlaması pasiftir. Devre dışı bırakma, Güvenli sil ve kota güncellemesi farklı etkilere sahiptir.',
'Kullanıcı Oluştur ile kaydedin. Detay ekranında hesabı doğrulayın. Geçici bilgiyi yalnız ilgili kişiye güvenli kanalla verin; kendi hesabınız veya tek yönetici üzerinde tehlikeli işlem yapmayın.')

add('Belge rolü ve izin kapsamı','Yönetim → Roller ve Yetkiler → Roller. Bir rol tanımı birden fazla kullanıcıya atanabilir.',[
('Rol anahtarı','Yeni rolde zorunlu','2–40 harf rakam alt çizgi. Örnek: TO_INCELEYEN. Sunucu anahtarı standartlaştırır; sonradan kimliği değiştirmeyin.'),
('Rol adı','Zorunlu','2–120 karakter. Örnek: Teknik Ofis inceleyen. Kullanıcıya anlaşılır görev adı verin.'),
('Açıklama','İsteğe bağlı','En çok 500 karakter. Rolün hangi işi yapmak için verildiğini yazın.'),
('Gizlilik yetkisi','Zorunlu seçim','1–5 seviye. Yalnız ihtiyaç duyulan seviyeyi seçin. Gizli belge için ayrıca ilgili görüntüleme izni gerekir.'),
('İzin seçimi','İhtiyaca bağlı','Görüntüle, indir, düzenle, incele, kontrol et, onayla gibi katalog izinleri. İlgili satırda Verilmedi yerine uygun kapsamı seçerek izin verin.'),
('Kapsam','İzin başına seçim','Kendi belgeleri, Atanan ve kendi belgeleri, Ekibi, Birimi, Belirli birimler veya Kurum geneli. Kurum geneli geniştir; yalnız gerçekten gerekli görevde kullanın.')],
'Sistem rollerinin ve yalnız sisteme ait izinlerin değiştirme kısıtları vardır. Ataması bulunan rol silinemez. Rolün adı değil, seçilmiş izinleri ve kapsamı sonuç üretir.',
'Rolü kaydedin. Ardından Atamalar sekmesinde doğru kişi ve birime atayın. Eğitim belgesinde farklı kullanıcıyla gereken işlemleri ve gereksiz erişimin kapalı kaldığını kontrol ettirin.')

add('Rol ataması izin istisnası ve vekalet','Bunlar aynı kişiye ilişkin üç farklı yetki kaydıdır. İşlemi doğru sekmede yapın.',[
('Kullanıcı / rol','Atamada zorunlu','Aktif kullanıcı ve tanımlı rolü seçin. Aynı adlı kişi ve benzer rolü kontrol edin.'),
('Birim','İsteğe bağlı seçim','Belirli birim veya kurum geneli. Boş seçimin geniş anlamını okuyun; İK görevine yanlışlıkla bütün kurum kapsamı vermeyin.'),
('Başlangıç / bitiş','Atama ve istisnada isteğe bağlı','Başlangıç boşsa yürürlük varsayılanı uygulanır; bitiş boşsa açık uçlu olabilir. Geçici görevlerde tarih girin.'),
('Gerekçe','Atamada isteğe bağlı','En çok 500 karakter. Örnek: Teknik Ofis raporlarını inceleme görevi.'),
('İzin / kapsam / etki','İstisnada zorunlu','İzin ver veya Reddet. Açık ret diğer izin yolunu engelleyebilir. Tek bir özel ihtiyacı geniş kurumsal istisnayla çözmeyin.'),
('İstisna gerekçesi','Zorunlu','En çok 500 karakter. Neden standart rolden farklı davrandığınızı açıklayın.'),
('Vekalet veren ve alan','Vekalette zorunlu','İki farklı kişi. Kişi kendisine vekalet veremez.'),
('Devredilecek rol ve birim','Vekalette zorunlu / seçim','Veren kişinin sahip olduğu uygun rol ve kapsam. Ayarlar ekranında kullanıcı kendi rollerinden seçer.'),
('Vekalet başlangıç ve bitiş','Zorunlu','Bitiş başlangıçtan sonra. Örnek: görevli kişinin izin tarihleri.'),
('Vekalet gerekçesi','Zorunlu','3–500 karakter. Örnek: Teknik inceleme sorumlusunun izin süresinde görev devamlılığı.')],
'Vekaletle alınan rol tekrar sınırsız devredilemez. Vekalet ve gizlilik koşulları her işlemde denetlenir. Saklama incelemesinde aynı kişinin vekili ikinci bağımsız kişi sayılmaz.',
'Rol ata, İstisna ekle veya Vekalet oluştur ile kaydedin. Listeden tarih, birim ve kişileri kontrol edin. Gereksiz kayıtları kaldırma/iptal aracıyla sona erdirin; geçmiş karar kaydını değiştirmez.')

add('İş akışı adımları ve organizasyon birimleri','İş akışı belgenin ilerleyeceği sırayı; birim ise kurum içindeki kapsamı belirler.',[
('Akış anahtarı','Yeni akışta zorunlu','2–60 küçük harf rakam alt çizgi veya tire. Örnek: teknik-olcum-onay. Mevcut kimlik korunur.'),
('Akış adı','Zorunlu','2–120 karakter. Örnek: Teknik Ofis ölçüm inceleme ve onayı.'),
('Akış açıklaması','İsteğe bağlı','En çok 500 karakter. Hangi belgelerde kullanıldığını yazın.'),
('Belge türü / birim','İsteğe bağlı seçim','Boş seçim tüm türler veya tüm birimler anlamına gelebilir; kapsamı dikkatle kontrol edin.'),
('Etkin','Seçim','Yeni kullanım için açık/pasif durum. Kullanılmış akışı silmek yerine pasifleştirmek gerekebilir.'),
('Adım adı','Her adımda zorunlu','En çok 120 karakter. Örnek: Saha ölçümlerinin teknik kontrolü.'),
('Adım türü','Zorunlu seçim','İnceleme, Teknik kontrol veya Nihai onay. Son adım nihai onay olmalıdır; en az bir adım gerekir.'),
('Beklenen rol','İsteğe bağlı','Görev sorumluluğu ipucudur. Bu seçim gerçek yetki kontrolünün yerine geçmez.'),
('Birim adı','Birimde zorunlu','2–120 karakter. Örnek: Demiryolu Teknik Ofis.'),
('Birim kodu','İsteğe bağlı','En çok 40 karakter. Örnek: TO. Belge kod şemasının otomatik tanımı değildir.'),
('Üst birim','İsteğe bağlı','Hiyerarşide bağlı birim; boş seçim en üst düzeydir.')],
'Adım ekle ve kaldır ile sırayı düzenleyin; mevcut onay adımını kontrol edin. Departman alanlarını eşle işlemi alan ve birim eşleşmesini kurar. Bu ekranda birim düzenleme/silme araçları bulunduğunu varsaymayın.',
'Akışı kaydet veya Birim ekle düğmesini kullanın. Yeni eğitim belgesinde doğru akışın seçildiğini ve adımların beklenen sırada ilerlediğini kontrol edin; çalışan belgelerin geçmişini yeniden yazmayın.')

add('Sistem ayarları bildirimler ve aktivite filtreleri','Platform sınırları sistem yöneticisi; bildirim tercihleri hesabın kendisi tarafından yönetilir.',[
('Oturum süresi','Zorunlu','1–168 saat. Uzun süre güvenlik ve kullanım dengesini etkiler.'),
('Azami dosya boyutu','Zorunlu','1–100 GB; normal dosya aktarımı için. Belge yüklemede 20 MiB üst sınırının yerine geçmez.'),
('Eşzamanlı yükleme','Zorunlu','1–10. Aynı anda çalışan normal dosya aktarım sayısı.'),
('Kullanıcı başına alan','Zorunlu','1–100. Yeni alan açma sınırı; mevcut üyelik sayısıyla aynı değildir.'),
('Varsayılan kullanıcı kotası','Zorunlu','1–1024 GB. Yeni hesaplara başlangıç değeri verir.'),
('Uyarı / kritik doluluk','Zorunlu','Uyarı %1–98; kritik %2–99. Uyarı kritik eşikten küçük olmalıdır.'),
('Dış paylaşım / arşiv / görev ayrılığı','Seçim','Özelliğin platform politikasını yönetir. Kapamak geçmiş dış indirmeleri geri almaz; görev ayrılığı hazırlayanın nihai onayını sınırlar.'),
('AI sınıflandırma','Servise bağlı seçim','Bağlantı ve ortam ayarı da gerekir. Seçeneği açmak servisi kurmaz. Canlı profilde AI kapalıdır.'),
('İş akışı işleme hatırlatma tercihleri','Kullanıcı seçimi','Bildirim merkezinden seçimleri kaydedin. Kapatmak görevleri veya denetim kaydını silmez.'),
('Yalnız okunmamış','Liste filtresi','Yalnız henüz okunmadı işaretli bildirimleri gösterir.'),
('Aktivite Sonuç / İşlem / Kullanıcı / Tarih','İsteğe bağlı','Başarılı, Reddedildi, Başarısız ve diğer koşullarla denetim listesini daraltın. Ret işlemiyle erişimin reddedilmesi farklı olabilir.')],
'Sistem ayarlarında değişiklik bütün platformu etkiler. Aktivite listesi izin kapsamıyla sınırlıdır; kullanıcıya görünmeyen kaydın olmadığı sonucuna varmayın. Kuruma özgü ayrıcalıklı hesap politikası ayrıca geçerlidir.',
'Sistem Ayarlarını Kaydet veya Tercihleri kaydet ile tamamlayın. Ayarı yeniden açıp doğrulayın. Aktiviteyi CSV Dışa Aktar ile alırken hassas işlem bilgilerini güvenli saklayın.')
