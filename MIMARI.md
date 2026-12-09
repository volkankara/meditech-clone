# Portal mimarisi ve geliştirme sırası

## Uygulanan pilot kapsamı

Kurum üyeliği, işyeri erişimi ve tarihli personel görevlendirmeleri eklendi. Mevcut İK ve doküman sorguları kurum kapsamında çalışıyor. İSG bildirimi, uzman değerlendirmesi, düzeltici faaliyet ataması, kanıt ve bağımsız kapanış üst menüden kullanılabiliyor. Tarihsel doküman bağlantısı yayımlanmış sürüme yapılıyor. Docker ve PostgreSQL üzerinde kesintili yanıt, yeniden gönderim ve sürüm geri dönüşü için tekrarlanabilir prova mevcut. Kurulum ve prova adımları [README](README.md) içinde.

Aşağıdaki planda kalite denetimi, uygunsuzluk, risk değerlendirmesi, eğitim ve işyerleri toplam raporu sonraki aşamalardır.

## Ürün ve kurulum

İlk müşteri tek kurum ve birden fazla işyerinden oluşuyor. İleride aynı portalı kullanan her bağımsız firma ayrı bir kurum olacak. İSG ve kalite kayıtlarının asıl kaynağı portal olacak. Bimser QDMS kalite süreçleri için ürün referansı.

Önerilen yapı mevcut React arayüzü, Express API ve PostgreSQL üzerinde modüler bir monolit. İK, Dokümanlar, İSG ve Kalite kendi iş kurallarını ve kayıtlarını yönetir. Çalışma Alanım, kullanıcının görebildiği işleri bu modüllerden toplar. İşlemi sonuçlandırma ve yetki kontrolü ilgili modülde kalır. Docker uygulama sürümünü paketler. İş modülleri aynı sürümde yayımlanır.

## Kurum, işyeri ve erişim

| Kavram | Karar |
| --- | --- |
| Kurum | Bir firmanın veri ve yönetim sınırıdır. İlk sürümden itibaren ortak PostgreSQL içinde her kuruma ait kaydın kurumu doğrudan ya da zorunlu üst kaydı üzerinden belirlenir. |
| İşyeri | Tek kuruma bağlı fiziksel çalışma yeridir. Olay ve denetim gerçekleştiği işyerini taşır. Personelin sonradan başka yere atanması olay geçmişini değiştirmez. |
| Departman | Kurumun organizasyon ağacıdır. Bir departman birden fazla işyerine hizmet verebilir. Çalışanın işyeri görevlendirmeleri başlangıç ve bitiş tarihleriyle ayrıca tutulur. |
| Hesap ve üyelik | Giriş hesabı ortak kimliktir. Personel bağlantısı, görev ve yetkiler kurum üyeliğine bağlanır. Aynı kişi bir kurumda kalite yöneticisi, diğerinde yalnızca çalışan olabilir. |
| Erişim | API her istekte kurum üyeliğini, izin verilen işyerlerini, yapılacak işlemi ve mevcut kayıt kısıtlarını birlikte denetler. Kurum yöneticisinin yetkisi kendi kurumuyla sınırlıdır. Genel dokümanlar kendi kurumunda paylaşılır. Departman ve kısıtlı erişim kuralları uygulanmaya devam eder. |

Kurum ve işyeri seçimi istekle açıkça taşınır. Böylece iki tarayıcı sekmesinin farklı işyerlerinde açık olması yanlış yere kayıt yazılmasına yol açmaz. Sunucu seçimi kullanıcının üyeliğiyle doğrular. Aynı kuruma ait olması gereken kayıtlar arasında bileşik yabancı anahtar kullanılır. Personel sicili ve departman adı gibi iş anahtarlarının benzersizliği kurum kapsamında uygulanır. Arama, sayaç, onay kuyruğu ve dosya indirme aynı kurum kapsamını kullanır. Gelecekte eklenecek dışa aktarma işlemlerinde de aynı kapsam uygulanmalıdır. Arayüzün veri önbelleği de kurum ve işyeri seçimine göre ayrılır.

## Mevcut verinin geçişi

1. Kurum, işyeri ve üyelik tablolarını ekle. Mevcut kurulumu ilk kurumla ilişkilendir. Aktif ve pasif personeli, hesapları, dokümanları ve işlem geçmişini kapsa.
2. Mevcut rollerden ilk kurumun üyeliklerini üret. Personel ve işyeri eşlemesini kurumun doğruladığı listeden yap. İşyeri bilgisi eksik olan geçmiş kayıtları kurum kapsamında, eşleme bekliyor olarak tut. Yeni saha bildiriminde işyerini zorunlu kıl.
3. Geçişte iki uygulama sürümünün de ürettiği kayıtların kurum bağlantısını koru. Geri doldurma sonrası kayıt sayılarını, ilişkileri ve mevcut izinleri karşılaştır. Sonra zorunlu alanları ve kurum bazlı benzersizlikleri devreye al.
4. İkinci firmayı açmadan önce liste, detay, güncelleme, dosya ve onay işlemlerinde kurum sınırını doğrula. Aynı sicilli iki çalışanı farklı kurumlarda kaydetmeyi, iki işyerinden yalnızca birine yetkili uzmanı ve birden fazla kuruma üye hesabı test et. Eski sürüme dönüş penceresi kapandıktan sonra eski alanları kaldır.

## Geliştirme sırası

| Sıra | Teslim | Tamamlanma ölçütü |
| --- | --- | --- |
| 1 | Kurum ve işyeri temeli. Önce mevcut İK, Dokümanlar ve onay merkezini bu modele geçir. Aynı aşamada test ortamında sürüm geçişini kur. | İzin ve doküman onayı önceki iş kurallarıyla çalışır. Yetkisiz işyerinin kaydı ve sayaçları görünmez. İki deneme kurumu birbirinin verisine erişemez. |
| 2 | İlk İSG akışı. Çalışan bir işyerinde ramak kala bildirir. İSG uzmanı kaydı inceler, kararı ve gerekçesini işler. | Bildirim, seçilen işyerinin yetkili uzmanına ulaşır. Olayın yeri, karar ve işlem geçmişi izlenebilir. |
| 3 | İlk kalite akışı. İSG uzmanı olaydan düzeltici faaliyet açar. Kalite modülü sorumlu, termin, kanıt, etkinlik kontrolü ve kapanışı yönetir. | İSG ekranından aynı faaliyetin durumu izlenir. Tekrarlanan gönderim ikinci faaliyet yaratmaz. Yetkili doğrulayıcının kararı ve varsa ilgili yayımlanmış talimat sürümü kayda bağlanır. |
| 4 | Kalite denetimi ve uygunsuzluk. Denetim planı, bulgu ve uygunsuzluktan aynı düzeltici faaliyet sürecini başlat. | Bir faaliyet hem kaynak bulguya hem kullanılan doküman sürümüne kadar izlenebilir. Açık ve geciken işler yetkili işyerleri bazında raporlanır. |
| 5 | İSG kapsamını genişlet. Saha risk değerlendirmesi ve eğitim takibini aynı personel, işyeri ve doküman kayıtlarıyla kur. | Pilot kurumun önceliğine göre modüller ayrı ayrı devreye alınabilir. Muayene eklenecekse klinik verilere özgü erişim kapsamı önce tasarlanır. |

## Üst menünün tasarım yönü

Volkan Bey'in kurduğu rol bazlı görünürlük, ortak onay merkezi, doküman sürümleri ve bağımsız onay kuralı yeni arayüzde korunacak işlevlerdir. Masaüstünde önerilen üst menü **Çalışma Alanım · İSG · Kalite · İnsan Kaynakları · Dokümanlar**. İkinci satır yalnızca seçili modülün işlemlerini gösterir. Mobilde aynı gruplar açılır menüye dönüşür.

İlk kurumda işyeri seçici başlıkta görünür. Birden fazla kurum üyeliği olan kullanıcı ayrıca kurumunu seçer. Planlanan “Tüm yetkili işyerleri” görünümü izleme ve raporlama için kullanılacak. Saha kaydı açarken somut bir işyeri seçilir ve kaydetmeden önce adı formda görünür. Planlanan rol bazlı ana sayfada çalışan kendi görevlerini, İSG uzmanı inceleme bekleyen olayları ve kalite sorumlusu geciken faaliyetleri görecek. İlk tasarım prototipi bildirim açma, sorumlu atama ve kapanışı doğrulama görevleri üzerinden değerlendirilir.

## Güncelleme ve büyüme

Uygulama imajı ve PostgreSQL ayrı yaşam döngülerine sahip olur. Bir yayın sırasında önce eski sürümle uyumlu şema değişikliği uygulanır. Yeni uygulama konteyneri aynı kalıcı veritabanına bağlanır. Hazırlık kontrolü ve temel iş akışı doğrulaması geçince trafik yeni sürüme alınır. Önceki sürüm devam eden istekleri bitirir. Açık sekmeler için eski arayüz dosyaları ve API uyumluluğu geçiş boyunca korunur. Geri dönüş aynı veritabanı üzerinde önceki uygulama sürümüne trafik aktarılarak denenir.

Pilot öncesi bir kullanıcı oturumu açıkken sürüm geçişi ve geri dönüş provası yapılır. Gönderilen bildirimin tek kez kaydedildiği ve sonrasında açılabildiği doğrulanır. Beklenen eşzamanlı kullanıcı sayısı ve belge yüküyle kapasite ölçülür. Tek sunucunun arızasına karşı süreklilik isteniyorsa uygulama, trafik yönlendirme ve veritabanı ayrı arıza noktaları olarak yedeklenir. Yedekten geri yükleme ayrıca denenir.
