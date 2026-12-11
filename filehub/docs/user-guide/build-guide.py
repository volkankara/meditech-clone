#!/usr/bin/env python3
"""Build the reader-facing FileHub manual with bundled python-docx.

Content verified against portal-app, app/dms, app/access and DMS access policy.
Render with the documents skill's render_docx.py before delivery.
"""
from pathlib import Path
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / 'artifacts/documents/FileHub-Tum-Sistem-Kullanim-Kilavuzu.docx'
doc = Document()
section = doc.sections[0]
section.page_width, section.page_height = Inches(8.5), Inches(11)
section.top_margin, section.bottom_margin = Inches(.7), Inches(.65)
section.left_margin, section.right_margin = Inches(.8), Inches(.8)
section.footer_distance = Inches(.3)
for name in ['Normal', 'Title', 'Subtitle', 'Heading 1', 'Heading 2', 'Heading 3']:
    style = doc.styles[name]
    style.font.name = 'Arial'
    style.font.color.rgb = RGBColor(0, 0, 0)
    style.font.underline = False
for border in list(doc.styles.element.iter(qn('w:pBdr'))):
    border.getparent().remove(border)
doc.styles['Normal'].font.size = Pt(11)
doc.styles['Normal'].paragraph_format.line_spacing = 1.12
doc.styles['Normal'].paragraph_format.space_after = Pt(7)
doc.styles['Title'].font.size = Pt(29)
doc.styles['Title'].font.bold = True
doc.styles['Heading 1'].font.size = Pt(20)
doc.styles['Heading 1'].paragraph_format.space_after = Pt(13)
doc.styles['Heading 1'].paragraph_format.space_before = Pt(0)
doc.styles['Heading 2'].font.size = Pt(13)
doc.styles['Heading 2'].paragraph_format.space_before = Pt(11)
doc.styles['Heading 2'].paragraph_format.space_after = Pt(6)
doc.styles['Heading 2'].font.bold = True
doc.core_properties.title = 'FileHub Tüm Sistem Kullanım Kılavuzu'
doc.core_properties.subject = 'Çalışanlar alan sahipleri ve sistem yöneticileri için kullanım'
doc.core_properties.author = 'FileHub'
doc.core_properties.keywords = 'İK, Teknik Ofis, demiryolu, belge yönetimi, kullanım kılavuzu'
doc.core_properties.comments = ''

bookmark_id = 0
def bookmark(paragraph, name):
    global bookmark_id
    bookmark_id += 1
    start, end = OxmlElement('w:bookmarkStart'), OxmlElement('w:bookmarkEnd')
    start.set(qn('w:id'), str(bookmark_id)); start.set(qn('w:name'), name)
    end.set(qn('w:id'), str(bookmark_id))
    paragraph._p.insert(0, start); paragraph._p.append(end)

def link(paragraph, title, anchor):
    element = OxmlElement('w:hyperlink'); element.set(qn('w:anchor'), anchor)
    run = OxmlElement('w:r'); props = OxmlElement('w:rPr')
    color = OxmlElement('w:color'); color.set(qn('w:val'), '184B78'); props.append(color)
    size = OxmlElement('w:sz'); size.set(qn('w:val'), '22'); props.append(size)
    run.append(props); text = OxmlElement('w:t'); text.text = title; run.append(text)
    element.append(run); paragraph._p.append(element)

def p(text):
    paragraph = doc.add_paragraph(text)
    paragraph.paragraph_format.widow_control = True
    return paragraph

def h(text):
    return doc.add_heading(text, 2)

def steps(items):
    for i, text in enumerate(items, 1):
        paragraph = doc.add_paragraph()
        paragraph.paragraph_format.left_indent = Inches(.2)
        paragraph.paragraph_format.first_line_indent = Inches(-.2)
        paragraph.paragraph_format.space_after = Pt(7)
        paragraph.add_run(f'{i}. ').bold = True
        paragraph.add_run(text)

def note(label, text):
    paragraph = doc.add_paragraph()
    paragraph.add_run(label + ' ').bold = True
    paragraph.add_run(text)

def table(headers, rows, widths):
    t = doc.add_table(rows=1, cols=len(headers)); t.autofit = False
    for c, width in zip(t.columns, widths): c.width = Inches(width)
    for i, value in enumerate(headers): t.rows[0].cells[i].text = value
    for values in rows:
        cells = t.add_row().cells
        for i, value in enumerate(values): cells[i].text = value
    for rindex, row in enumerate(t.rows):
        for cindex, cell in enumerate(row.cells):
            cell.width = Inches(widths[cindex]); cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
            pr = cell._tc.get_or_add_tcPr()
            borders = OxmlElement('w:tcBorders')
            for edge in ['top','left','bottom','right']:
                border = OxmlElement('w:' + edge)
                for k, v in [('val','single'),('sz','6'),('color','D9D9D9')]: border.set(qn('w:' + k), v)
                borders.append(border)
            pr.append(borders)
            margins = OxmlElement('w:tcMar')
            for edge in ['top','left','bottom','right']:
                m = OxmlElement('w:' + edge); m.set(qn('w:w'),'100'); m.set(qn('w:type'),'dxa'); margins.append(m)
            pr.append(margins)
            shade = OxmlElement('w:shd'); shade.set(qn('w:fill'), '173B5D' if rindex == 0 else ('F3F6F8' if rindex % 2 == 0 else 'FFFFFF')); pr.append(shade)
            for paragraph in cell.paragraphs:
                paragraph.paragraph_format.space_after = Pt(2)
                paragraph.paragraph_format.line_spacing = 1.05
                for run in paragraph.runs:
                    run.font.size = Pt(10)
                    run.font.color.rgb = RGBColor(255,255,255) if rindex == 0 else RGBColor(0,0,0)
                    run.bold = rindex == 0
        if rindex == 0:
            header = OxmlElement('w:tblHeader'); row._tr.get_or_add_trPr().append(header)
        else:
            cant = OxmlElement('w:cantSplit'); row._tr.get_or_add_trPr().append(cant)
    p('')

CHAPTERS = [
 'Kılavuzu kullanma ve temel kavramlar',
 'Giriş yapma ve hesabı güvenli kullanma',
 'Ekranları tanıma ve günlük işe başlama',
 'Ortak alan oluşturma ve görünürlüğü seçme',
 'Üyeler alan rolleri ve sahiplik',
 'Kişisel alanlar kota ve alanın kapatılması',
 'Dosya ve klasörlerle çalışma',
 'Kesilen yüklemeye devam etme ve dosya sorunları',
 'Şirket dışı paylaşım bağlantıları',
 'ZIP arşivleri ve yedek arasındaki fark',
 'Belge Merkezi ve belge kaydının mantığı',
 'İlk belgeyi yükleme ve bilgileri doldurma',
 'Belge türleri ve dinamik alanlar',
 'Ana kod alt kod ve belge numarası',
 'Belge Kabul ve gelen dosyaların kontrolü',
 'Sınıflandırma ve doğru departmana yönlendirme',
 'Belge erişimi ve gizlilik kararları',
 'Belge detaylarını okuma ve ilişkiler kurma',
 'İnceleme kontrol ve onay süreci',
 'Görev atama havale ve departman değişikliği',
 'Dosya sürümleri ve revizyon oluşturma',
 'Arama filtreler ve envanter',
 'Görüşler geçmiş etkinlik ve bildirimler',
 'Saklama politikaları ve imha incelemesi',
 'İK için uçtan uca kullanım örnekleri',
 'Demiryolu Teknik Ofis için kullanım örnekleri',
 'Yönetici için kullanıcı ve sistem işlemleri',
 'Yönetici için roller birimler ve iş akışları',
 'Vekaletler ve isteğe bağlı servisler',
 'Sık karşılaşılan sorunlar ve çözüm adımları',
 'Günlük kontrol listesi ve terimler',
 'Gerçek ekranlar üzerinden kısa alıştırmalar',
]

title = doc.add_paragraph('FileHub Tüm Sistem Kullanım Kılavuzu', 'Title')
bookmark(title, 'Top')
p('Çalışanlar alan sahipleri ve sistem yöneticileri için')
p('Belge Merkezi Belge Kabul ve ortak dosya alanları')
p('6 Ekim 2026')
h('Bu kılavuzla neler yapabilirsiniz')
p('Bu kılavuz, FileHub içinde günlük dosya ve belge işlerinizi adım adım yürütmenize yardımcı olur. Bir dosyayı yüklemeyi, uygun kişilerin erişimine açmayı, incelemeye göndermeyi ve sonraki değişiklikleri takip etmeyi açıklar. Alan sahipleri için üyelik ve paylaşım işlemleri, sistem yöneticileri için de kullanıcı ve belge yönetimi ayarları ayrı bölümlerde yer alır.')
p('FileHub dosyaları saklar ve paylaşır. Belge Merkezi bu dosyaların belge bilgilerini, sürümlerini ve iş akışını yönetir. Belge Kabul ise henüz doğru yere yerleştirilmemiş gelen belgelerin kontrol edildiği bölümdür. Aynı belgeyi farklı ekranlarda görmek, dosyanın iki kez yüklenmiş olduğu anlamına gelmez.')
h('Örnekleri kendi işinize uyarlama')
p('Örneklerde İnsan Kaynakları ve demiryolu projelerinde çalışan Teknik Ofis kullanılır. Çalışan adları, belge başlıkları ve numaralar örnektir. Örnek bir tür, rol veya kod şeması kuruluşunuzda henüz tanımlı değilse, önce yöneticinizin bunu hazırlaması gerekir. Örnekler bir mühendislik onayının veya kurumunuzun personel politikasının yerine geçmez.')
note('Önemli', 'Ekrandaki düğmeler ve belgeler yetkinize göre değişir. Bir işlem anlatılıyor olsa bile, hesabınızın o işlemi yapma yetkisi olmayabilir. Kuruluşunuza özgü saklama sürelerini bu kılavuzdan değil, kurumunuzun onaylı kurallarından öğrenin.')
doc.add_page_break()
toc = doc.add_heading('İçindekiler', 1); bookmark(toc, 'Contents')
p('Başlıklara tıklayarak ilgili bölüme gidebilirsiniz. Bölüm sonlarındaki bağlantı sizi bu listeye geri getirir.')
for index, title in enumerate(CHAPTERS, 1):
    if index == 17: doc.add_page_break(); doc.add_heading('İçindekiler devamı', 1)
    paragraph = doc.add_paragraph()
    paragraph.paragraph_format.space_after = Pt(8)
    link(paragraph, f'{index}  {title}', f'Chapter{index}')

def chapter(index):
    doc.add_page_break()
    paragraph = doc.add_heading(CHAPTERS[index - 1], 1); bookmark(paragraph, f'Chapter{index}')
    p(f'Bölüm {index}')

def back():
    paragraph = doc.add_paragraph(); paragraph.paragraph_format.space_before = Pt(8)
    link(paragraph, 'İçindekilere dön', 'Contents')

chapter(1)
p('İlk kez kullanıyorsanız giriş ve ekranları tanıma bölümlerinden başlayın. Hemen bir belge yüklemeniz gerekiyorsa 12. bölümü, size gelen bir işi tamamlamak istiyorsanız 19. ve 20. bölümleri okuyun. Bir alanı yönetiyorsanız üyeler, paylaşım ve kota bölümleri işinizi kolaylaştırır.')
h('Dosya belge ve alan ne demektir')
p('Dosya, bilgisayarınızda bulunan PDF, Word belgesi, görsel veya başka bir içeriktir. Belge kaydı, bu dosyaya eklenen başlık, numara, tür, gizlilik ve iş akışı bilgileridir. Ortak alan ise dosyaların saklandığı ve kullanıcıların erişiminin belirlendiği çalışma yeridir. Bir belge kaydının birden fazla dosya sürümü olabilir.')
p('Örneğin “İK Uyum Eğitimi.pdf” bir dosyadır. Belge Merkezi içinde aynı dosyanın “2026 İK Uyum Eğitimi” başlığı, belge numarası ve onay geçmişi bulunabilir. Dosyadaki bir sayfa düzeltildiğinde aynı belgeye yeni sürüm eklenir; baştan ayrı bir kayıt açmak zorunda değilsiniz.')
h('Talimatları nasıl okuyabilirsiniz')
p('Numaralı adımlar işlemleri sırayla yapmanızı sağlar. “Beklenen sonuç” paragrafı başarılı işlemin ekranda nasıl anlaşılacağını açıklar. “Dikkat” bilgileri yanlış alanı açma, gereğinden fazla yetki verme veya yanlış sürümü kullanma gibi hataları önlemeye yardımcı olur.')
note('Başlamadan önce', 'Dosyanızın nerede olduğunu, hangi departmana ait olduğunu ve kimlerin görmesi gerektiğini belirleyin. Bu üç bilgi yükleme sırasında doğru alanı ve gizlilik seviyesini seçmenizi sağlar.')
h('Yanlış işlem yapmaktan kaçınma')
p('Bir kayıt açılmıyorsa aynı dosyayı tekrar tekrar yüklemeyin. Önce filtreleri, görevlerinizi ve yetkinizi kontrol edin. İşlem başarısızsa ekrandaki hata mesajını not edin. Gizli dosyayı hata bildirimi için e-posta veya mesaj grubuna eklemeyin; destek ekibine yalnız gerekli kimliği ve hata bilgisini verin.')
back()

chapter(2)
p('FileHub hesabınızı kuruluşunuz verir. Yerel kullanıcı hesabıyla giriş veya yapılandırılmış bir ortamda ERP üzerinden giriş kullanılabilir. Giriş yöntemi seçiminiz, belge ve alan yetkilerinizi kendiliğinden genişletmez.')
h('Normal giriş')
steps(['Kuruluşunuzun FileHub adresini tarayıcıda açın. Adresin doğru olduğundan emin olun. Yerel denemede size verilen localhost adresi kullanılır.', 'Kullanıcı adınızı ve size ait parolayı girin. Giriş Yap düğmesine basın. Paylaşılan bir bilgisayarda tarayıcının parolayı kaydetmesine izin vermeyin.', 'Ana ekran açıldığında sağ üstteki adın kendi adınız olduğunu kontrol edin. Yanlış hesap açıksa sol alttaki profil alanından çıkış yapın.'])
h('İlk girişte geçici parolayı değiştirme')
p('“Geçici parolanızı değiştirin” ekranı açılıyorsa diğer ekranları kullanmadan önce yeni parola oluşturmanız gerekir. Geçici parolanızı, yeni parolanızı ve yeni parolanın tekrarını yazın. Yeni parola en az 12 karakterden oluşmalı; büyük harf, küçük harf, rakam ve özel karakter içermelidir. Parolayı Değiştir ve Devam Et düğmesini kullanın.')
h('Parola unutulursa')
p('Yerel hesap için sistem yöneticinizden tek kullanımlık sıfırlama kodu isteyin. Giriş ekranındaki “Sıfırlama kodum var” bağlantısından kodu ve yeni parolayı girin. Kod süreli ve tek kullanımlıktır. ERP tarafından yönetilen hesabın parolası ERP üzerinden yönetilir; FileHub yöneticisi o hesabın parolasını burada sıfırlayamaz.')
note('Oturum güvenliği', 'Sağ üstte adınıza tıklayıp Ayarlar içinde “Diğer oturumları kapat” seçeneğini kullanabilirsiniz. İşiniz bittiğinde özellikle ortak bilgisayarda çıkış yapın. Parolanızı veya sıfırlama kodunuzu başka çalışanlarla paylaşmayın.')
back()

chapter(3)
p('Sol menü, işinize göre ekranlar arasında geçiş yapmanızı sağlar. Küçük ekranda menü gizlenebilir; sol üstteki menü simgesinden açabilirsiniz. Sağ üstteki zil bildirimleri, soru işareti kısa yardımı açar. Adınıza tıklamak hesap ayarlarına götürür.')
table(['Ekran', 'Burada ne yapılır'], [('Genel Bakış','Erişebildiğiniz alanları, kullanılan depolamayı ve yüklemeleri görürsünüz.'),('Ortak Alanlar','Bir alanı açar; dosya, belge, üye ve alan ayarlarını yetkinize göre kullanırsınız.'),('Belge Merkezi','Belgeleri arar, yükler, sürümlerini ve iş akışını yönetirsiniz.'),('Belge Kabul','Gelen belgeleri kontrol eder ve yetkiniz varsa doğru alana yönlendirirsiniz.'),('Aktivite','Size gösterilen işlem kayıtlarını incelersiniz.'),('Arşivler','ZIP paketlerinin hazırlık durumunu izler ve yetkiniz varsa indirirsiniz.')], [1.45,5.35])
h('Güne başlamak için kısa sıra')
steps(['Zil simgesini açıp yeni görev veya durum bildirimi olup olmadığını kontrol edin.', 'Belge Merkezi içinde Bana atananlar bölümüne bakın. İşlem bekleyen belge varsa başlığına tıklayın.', 'Dosya gönderecekseniz önce hedef alanı kontrol edin. Belge olarak sürümlenecekse Belge Yükle yolunu, sıradan dosya olarak saklanacaksa alan içindeki Dosya Yükle yolunu kullanın.'])
note('Yönetim menüsü', 'Kullanıcılar, Roller ve Yetkiler ve Sistem Durumu gibi yönetim ekranları sistem yöneticilerine görünür. Bu menüleri görmemeniz tek başına bir hata değildir.')
back()

chapter(4)
p('Ortak alanı, aynı erişim ihtiyacına sahip dosyalar için oluşturun. Her dosya için ayrı alan açmak yerine, bir departman veya çalışma grubu için anlamlı bir alan kullanın. Farklı gizlilik gerektiren içerikleri aynı geniş erişimli alanda toplamayın.')
h('Yeni alan oluşturma')
steps(['Ortak Alanlar ekranında Ortak Alan Oluştur düğmesine basın.', 'Alan adını açık yazın. Örneğin “İK Kontrollü Belgeler” veya “Teknik Ofis Hat A Çalışma Belgeleri”. Açıklamaya alanın kapsamını ve kimlerin kullanacağını yazın.', 'Görünürlükte Özel alan veya Şirket içi seçimini yapın. İK personel belgeleri için Özel alan kullanın.', 'Alan kotasını girin ve Alanı Oluştur düğmesine basın. Alan hazırlanırken bekleyin. Kurulum hatası görülürse alan kartındaki yeniden deneme seçeneğini kullanın veya yöneticinize bildirin.'])
h('Görünürlük kararının sonucu')
p('Özel alan, normal dosya erişiminde sahibi ve eklenen üyeler için kullanılır. Şirket içi alan, aktif şirket kullanıcılarına genel dosya görüntüleme ve indirme imkânı verir; üye olmayan kullanıcıya otomatik olarak düzenleme veya yükleme hakkı vermez. Belge Merkezi kayıtlarında ayrıca belge yetkileri ve gizlilik denetlenir.')
note('Dikkat', 'Şirket içi alan bir “yalnız onaylı belgeler” alanı değildir. Uygun gizlilik ve görüntüleme hakkı olan kullanıcılar taslakları da görebilir. Onay kararı, belgenin bütün şirkete otomatik olarak yayımlandığı anlamına gelmez.')
note('Basit örnek', 'İK eğitim duyurusu geniş erişim için uygun olabilir. Çalışanın kişisel evrakı aynı geniş erişimli alana konmamalıdır. Teknik Ofis çalışma çizimleri için de ekip üyeleriyle sınırlı özel alan tercih edin.')
back()

chapter(5)
p('Alan sahibi, alanın üyelerini ve ayarlarını yönetir. Üyelere verilen alan rolü ise dosya ve içerik üzerinde hangi işlemleri yapabileceklerini belirler. Alan üyeliği ile belgeye özel rol aynı şey değildir; belgenin gizliliği ek kısıt koyabilir.')
h('Üye ekleme ve rol seçme')
steps(['Sahibi olduğunuz alanı açın ve Üyeler ve İzinler sekmesine geçin.', 'Üye ekleme düğmesini kullanın. Aktif kullanıcı listesinden doğru kişiyi seçin; adı benzer hesaplarda kullanıcı bilgisini de kontrol edin.', 'İş için gerekli olan en dar alan rolünü seçin ve Üye Ekle düğmesine basın. Kişiye hangi alana eklendiğini bildirin.'])
table(['Alan rolü','Temel içerik yetkisi'], [('Görüntüleyici','Görüntüleme ve indirme'),('Katkıcı','Görüntüleme, indirme ve yükleme'),('Editör','İçerik düzenleme ve silme dahil editör işlemleri'),('Onaylayan','Görüntüleme, indirme ve belge onayı'),('İçerik yöneticisi','Paylaşım ve belge onayı dahil geniş içerik işlemleri')], [1.9,4.9])
p('Bu roller üyeleri veya alan ayarlarını yönetme hakkı vermez. Bu işlemler alan sahibine aittir. Belge onayı için de mevcut belge durumu, iş akışı, gizlilik ve görev ayrılığı koşullarının sağlanması gerekir; rol adı tek başına her belgeyi onaylayabilmek anlamına gelmez.')
h('Sahipliği devretme')
p('Alan Ayarları içinde Sahipliği Devret bölümünden yeni sahibi seçin. İşlemi doğrulamadan önce doğru kişiyi seçtiğinizden emin olun. Yeni sahip üyeleri ve ayarları yönetir; eski sahip içerik yöneticisi olarak kalır. Departman değişikliği veya görev ayrılığında erişimleri yeniden gözden geçirin.')
back()

chapter(6)
p('Kişisel alan, sahibinin kullanımına yönelik bir alandır. Başka bir ortak alanda ekip arkadaşı olmanız, o kişinin kişisel belgelerini görebileceğiniz anlamına gelmez. Belgeler, yalnız dosya erişimi gereken kişiler için doğru ortak alana alınmalıdır.')
h('Kota bilgisini okuma')
p('Alan kartında ve alan detayında kullanılan, kalan ve toplam depolama gösterilir. Kota, bu alana ne kadar içerik konabileceğini belirler. Kullanıcı kotası ve alan kotası farklı sınırlardır; yeni alan veya yükleme bunlardan birine takılabilir. Ekrandaki GB gösterimi depolama miktarını ifade eder, dosya sayısını değil.')
steps(['Yüklemeden önce hedef alanın kalan miktarını kontrol edin.', 'Kalan alan yetmiyorsa başka uygun alan veya alan sahibinden kota düzenlemesi isteyin. Aynı dosyayı küçük isim değişiklikleriyle tekrar yükleyerek sorunu çözmeye çalışmayın.', 'Alan sahibi, Alan Ayarları içindeki kota değerini değiştirebilir. Kota kullanılan miktarın altına düşürülemez. Kullanıcı kotası için sistem yöneticisiyle görüşün.'])
h('Alanı kapatma ve yeniden açma')
p('Alan sahibi Alan Ayarları içinde Ortak Alanı Kapat düğmesini kullanabilir. Kapatma, üyelerin normal FileHub alanına ve sıradan dosyalarına erişimini durdurur. Aktif paylaşım bağlantıları ve devam eden yüklemeler iptal edilir. Mevcut Belge Merkezi kayıtları, geçerli belge izni olan kullanıcıya salt okunur gösterilmeye devam edebilir. Kapalı alanda belge üzerinde yazma işlemi yapılamaz. Sahip, kapalı alan kartından alanı yeniden açabilir.')
note('Dikkat', 'Alanı kapatma dosyaları fiziksel olarak imha etmez ve belgeye özel erişim izinlerinin kaldırılmasıyla aynı işlem değildir. Yeniden açılan alanda eski paylaşım bağlantılarının tekrar çalışacağını varsaymayın. Gerekirse yeni bağlantı oluşturun.')
note('Teknik Ofis örneği', 'Tamamlanan çalışma alanını kapatmak, o alandaki yeni yükleme ve düzenlemeyi durdurur. Yetkili çalışan geçmiş belgeyi salt okunur inceleyebilir. Bir kişinin bu geçmişi de görmemesi gerekiyorsa, ilgili belge ve rol izinlerini ayrıca değerlendirin.')
back()

chapter(7)
p('Dosyalar sekmesi, normal dosya ve klasör işleriniz içindir. Dosyayı buraya yüklemek, kendiliğinden belge numarası ve onay akışı olan bir Belge Merkezi kaydı oluşturmaz. Bu ayrımı yüklemeden önce yapın.')
h('Klasör açma ve dosya yükleme')
steps(['Ortak Alanlar içinde hedef alanı açın ve Dosyalar sekmesini seçin.', 'Gerekirse Yeni Klasör düğmesiyle açıklayıcı bir klasör oluşturun. Bir klasöre girmek için adına tıklayın; üstteki konum bağlantılarıyla geri dönün.', 'Dosya Yükle düğmesinden dosyaları seçin veya sürükleme alanına bırakın. Yüklemeler panelindeki ilerlemeyi takip edin.', 'Tamamlandı durumunu ve dosyanın doğru klasörde bulunduğunu kontrol edin. Yanlış klasöre yeni yükleme yapmadan önce doğru konuma geçtiğinizden emin olun.'])
h('Açma indirme ve düzenleme')
p('Dosya adına tıklamak, tür destekliyorsa içeriği ayrı tarayıcı sekmesinde açar. İndir simgesi dosyayı bilgisayarınıza alır. Yeniden adlandır simgesiyle daha anlaşılır bir ad verebilirsiniz. Silme yetkiniz varsa Çöp kutusuna taşı simgesi görünür. İsim değiştirmek veya çöp kutusuna taşımak öncesinde dosya ve konumunu kontrol edin.')
p('Tümü, Dosyalar ve Klasörler düğmeleri listedeki görünümü daraltır. Üst arama bu alandaki isimleri bulmanıza yardımcı olur. Bir filtre açıksa dosya kaybolmuş gibi görünebilir; filtreyi temizleyin.')
note('Dikkat', 'Portalda kullanıcının çöp kutusundan dosyayı geri alacağı bir ekran bulunmaz. Yanlış silme halinde alan sahibine veya destek ekibine hemen bildirin. Onaylı kurumsal belgelerin sürümlerini sıradan dosya işlemleriyle yönetmeyin; Belge Merkezi yolunu kullanın.')
back()

chapter(8)
p('Normal dosya yüklemelerinde Yüklemeler paneli dosyanın adını, ilerlemesini, yüklenen miktarı ve durumunu gösterir. Büyük bir dosya henüz tamamlanmadıysa listede hazır görünmesini beklemeyin. Aynı dosyayı tekrar seçmeden önce paneli kontrol edin.')
h('Yüklemeyi duraklatma ve sürdürme')
steps(['Yükleme sırasında Duraklat simgesine basarsanız işlem durur. Devam etmek için aynı satırdaki Devam et simgesini kullanın.', 'Bağlantı kesilirse “Bağlantı bekleniyor” veya bir hata durumu görebilirsiniz. Ağ bağlantısını kontrol edin ve ilgili yüklemeden devam edin.', 'Sayfa yenilendikten sonra dosya yeniden istenirse, bilgisayarınızdan aynı dosyayı seçin. Farklı içerikli veya sonradan değiştirilmiş bir dosyayla eski yüklemeyi sürdürmeye çalışmayın.', 'İptal simgesi, tamamlanmamış yüklemeyi iptal eder. Dosyayı göndermek istemiyorsanız iptal edin; tarayıcıyı kapatmanın her zaman aynı sonucu verdiğini varsaymayın.'])
h('Sınırlar ve hata mesajları')
p('En büyük dosya ve eşzamanlı yükleme sınırlarını Ayarlar içindeki Sistem sınırları bölümünden görebilirsiniz. Belge Merkezi yüklemesinin ayrıca belge dosyası sınırı vardır. Normal dosya yükleme sınırının yüksek olması, aynı büyüklükte dosyanın belge olarak kabul edileceği anlamına gelmez.')
note('Beklenen sonuç', 'Tamamlandı yazısı görüldüğünde doğru alan ve klasöre dönüp dosyayı kontrol edin. Önemli bir dosyada indirme yapıp içeriği açarak da doğrulayabilirsiniz. Sorun sürerse hata mesajı, dosya boyutu, saat ve hedef alan bilgisini desteğe iletin.')
note('İK örneği', 'Eğitim videosu normal dosya olarak yüklenebilir. Eğitim katılım tutanağı ise numara, tür ve onay geçmişi gereken bir belge olarak Belge Merkezi üzerinden yüklenmelidir.')
back()

chapter(9)
p('Dış paylaşım bağlantısı, şirket hesabı olmayan bir alıcının belirlenen içeriğe ulaşması için kullanılır. Bu özelliğin kuruluş ayarlarında açık ve hesabınızın paylaşım yetkisinin olması gerekir. Belgeye özel erişim vermek ile alan için dış bağlantı oluşturmak farklı işlemlerdir.')
h('Bağlantı oluşturma')
steps(['Yetkili olduğunuz alanı açın ve Paylaşımlar sekmesine geçin. Bağlantı Oluştur düğmesine basın.', 'Gerekirse bağlantı parolası belirleyin. Parolayı alıcıya bağlantıdan ayrı bir kanaldan iletin.', 'Son kullanma tarihini seçin. Alıcının ihtiyacına göre indirme ve yükleme izinlerini ayrı değerlendirin; gerekmeyen izni açmayın.', 'Bağlantıyı oluşturun ve gösterildiği anda güvenle kopyalayın. Pencere kapatıldığında bağlantının tamamı yeniden gösterilmez.', 'Alıcıyı ve içeriği son kez kontrol ederek bağlantıyı paylaşın. İş tamamlandığında Paylaşımlar listesinden Bağlantıyı iptal et seçeneğini kullanın.'])
h('Paylaşım kapsamını kontrol etme')
p('Portalın bağlantı formu ortak alan kökü için bağlantı oluşturur. Tek dosya gönderdiğinizi düşünerek, içinde başka dosyalar da bulunan geniş bir alanın bağlantısını paylaşmayın. Dış paylaşım, Belge Merkezi içindeki gizli kayıtları herkese açmak için kullanılmamalıdır. Belge yönetimi için ayrılmış dosya konumları normal paylaşım yoluyla dolaşıma çıkarılmaz.')
note('Teknik Ofis örneği', 'Dış paydaşın yalnız teslim paketi alması gerekiyorsa, kurumunuzun paylaşım kurallarına uygun ayrı bir teslim alanı hazırlayın. İç çalışma dosyalarını ve yorumları aynı alan kökünden paylaşmayın.')
note('Dikkat', 'Bağlantı iptal edilince, alıcının daha önce indirdiği kopya bilgisayarından otomatik olarak silinmez. Paylaşım kararını bu nedenle içerik ve alıcı bilgisiyle birlikte verin.')
back()

chapter(10)
p('ZIP arşivi, bir alanın içeriğini tek bir indirilebilir pakette toplar. Belge Merkezi içindeki Arşivle işlemi ise belge kaydının yaşam döngüsü durumunu değiştirir. Bu iki işlem farklıdır. Sağlayıcının sunucu yedeği de bunlardan ayrı bir kurtarma mekanizmasıdır.')
h('ZIP paketi oluşturma ve indirme')
steps(['Alan sahibi olarak alanı açın. Alan Ayarları içindeki ZIP Arşivi Oluştur bölümüne gidin.', 'Arşiv İşi Başlat düğmesine basın. Özellik kapalıysa bu işlem kullanılamaz.', 'Sol menüden Arşivler ekranını açın. İş sıraya alınır ve arka planda hazırlanır; sayfayı gerektiğinde Yenile düğmesiyle güncelleyin.', 'Hazır paket için İndir düğmesini kullanın. Paket indirilirken güncel alan ve belge erişiminiz yeniden kontrol edilir.', 'İş gereksiz hale geldiyse listeden İptal seçeneğini kullanın. Hazır paketler 7 gün tutulur; süre dolduğunda yeni paket gerekebilir.'])
h('Erişim değişirse')
p('Paketi oluşturmuş olmanız sonraki bütün indirmeleri garanti etmez. Yetki kaldırılır, alan kapanır veya belgenin erişimi değişirse eski paketin indirilmesi engellenebilir. Yeniden oluşturma uyarısı varsa güncel kapsamla yeni paket hazırlayın. Hatalı bir arşiv işini sürekli başlatmak yerine durum ve hata bilgisini inceleyin.')
note('Yedek değildir', 'ZIP, kullanıcı dosyalarını taşımak veya bir teslim paketi almak için yararlıdır. Uygulama veritabanı, roller, onay geçmişi ve sunucu kurulumu için tam kurtarma yedeğinin yerine geçmez. Canlı sunucu için sağlayıcı tam sunucu imajı yedeği alır; kullanıcılar FileHub menüsünden bu imajı geri yüklemez.')
note('İK örneği', 'Bir eğitim dönemi belgelerini tek pakette almak isteyebilirsiniz. ZIP indirmek belgelerin saklama politikasını değiştirmez ve kaynak kayıtları kendiliğinden silmez.')
back()

chapter(11)
p('Belge Merkezi, erişebildiğiniz kurumsal belgelerin ortak görünümüdür. Belgelerin dosyaları alanların Nextcloud depolamasında tutulur; numara, tür, sürüm ve işlem bilgileri belge kaydıyla birlikte yönetilir. Aynı alandaki Dosyalar sekmesi bütün bu kayıtların yerine geçen bir belge listesi değildir.')
h('Belgelerinizin görünümleri')
table(['Görünüm','Ne için kullanılır'], [('Tüm belgeler','Erişiminiz olan aktif kayıtlar içinde arama ve filtreleme'),('Onay kuyruğu','İş akışındaki bekleyen kayıtların incelenmesi'),('Bana atananlar','Size atanmış ve erişebildiğiniz görevlerin takibi'),('Belge işleme','Bekleyen veya hata alan metin çıkarımı işlerinin takibi'),('Kayıt arşivi','Arşivlenmiş veya iptal edilmiş kayıtların bulunması')], [1.8,5.0])
h('Belgeyi açma')
steps(['Belge Merkezi ekranında gerekli görünümü seçin.', 'Belge başlığına tıklayın. Detay penceresinde belge numarası, durum, gizlilik, varsa görevli ve işlem durumu gösterilir.', 'İçeriği okuyun ve yapmak istediğiniz işlemin düğmesinin mevcut olduğunu kontrol edin. Düğme görünmüyorsa yetki veya mevcut durum işlemi engelliyor olabilir.'])
p('Onay kuyruğunda gördüğünüz her belgeyi mutlaka siz onaylamazsınız. Belgeyi görmek, indirmek, düzenlemek ve onaylamak farklı izinlerdir. İnceleme görevi bulunan çalışanla nihai onaylayanın sorumluluğu ayrılabilir.')
note('Belge nereden gelir', 'Sistemin yönettiği dosya kullanıcının bilgisayarından yüklenir, taranmış evraktan gelir veya yapılandırılmış Gmail kabulüyle ek olarak alınır. Sistem dosyanın içeriğini sizin yerinize sıfırdan yazan bir Word editörü değildir. İçeriği dışarıda hazırlayıp mevcut dosyayı yükleyebilirsiniz.')
back()

chapter(12)
p('İlk yüklemede amaç, doğru dosyayı doğru alana kayıtlı belge olarak almaktır. Dosyanın içeriği ile belge bilgileri birlikte değerlendirilmelidir. Başlık veya tür için öneri çıkması, içeriğin doğru ve onaylı olduğu anlamına gelmez.')
h('Adım adım belge yükleme')
steps(['Belge Merkezi içinde Belge Yükle düğmesine basın. Belgeyi kabul sürecine alacaksanız, Belge Kabul içindeki “Tür ve belge bilgileriyle yükle” yolunu da kullanabilirsiniz.', 'Hedef ortak alanı seçin. Listede yalnız kullanabildiğiniz yükleme hedefleri görünür. İK personel belgesi için özel ve yetkileri dar bir alan seçin.', 'Dosyayı bilgisayarınızdan seçin. Formun gösterdiği tür ve boyut sınırına uyun. Aynı dosyanın daha önce kayıtlı olup olmadığını aramayla kontrol edin.', 'Başlığı açık yazın. Belge Türü alanına türün birkaç harfini yazarak katalogdan seçim yapın. Yeni türü bu kutuya serbest metin olarak yazıp oluşturamazsınız.', 'Belge tarihi, gizlilik ve gerektiğinde geçerlilik gibi bilgileri doldurun. Seçilen türe ait zorunlu dinamik alanları tamamlayın. Kurumun kod şeması departman seçimi istiyorsa bu bilgiyi de seçin.', 'Otomatik numara için numara alanını boş bırakın; kayıt sonrası üretilen numarayı kontrol edin. Manuel numara ancak kurumun kod politikası izin verirse kullanılabilir.', 'Formun yükleme düğmesiyle kaydı oluşturun. Metin işleme durumunu takip edin ve oluşan kaydı açıp bilgileri kontrol edin.'])
note('Proje alanı', 'Yeni belge yükleme formunda ayrı bir Proje alanı yoktur. Eski kayıtlarda proje bilgisi bulunabilir ve detay veya arama içinde görünebilir. Projeye özgü yeni bilgi gerekiyorsa yönetici uygun belge türüne dinamik alan tanımlayabilir.')
note('Beklenen sonuç', 'Belge kaydı ve ilk dosya sürümü oluşur. Aranabilir durumu metin işlemenin tamamlandığını ifade eder; kurumsal onay anlamına gelmez. Belgenin onay durumu ayrıca gösterilir.')
back()

chapter(13)
p('Belge türü, belgenin hangi işi anlattığını belirtir. Dinamik alanlar, o türe özel ek bilgilerdir. Böylece İK eğitim belgesi ile Teknik Ofis çizim kontrol belgesi aynı gereksiz alanları doldurmak zorunda kalmaz.')
h('Kullanıcı için tür seçimi')
p('Yüklemede Belge Türü kutusuna “eğitim” veya “çizim” gibi bir kelime yazın. Listeden kurumunuzda tanımlı türü seçin. Çok sayıda tür olduğunda aramayı biraz daha belirgin hale getirin. Tür araması Türkçe karakterli yazımı kolaylaştırır; buna rağmen listede bulunmayan türü rastgele başka bir tür gibi kaydetmeyin.')
p('Tür seçilince ona ait alanlar açılır. Örneğin İK eğitimi için eğitim tarihi ve eğitim adı, Teknik Ofis kontrol kaydı için hat kesimi ve çizim numarası istenebilir. Bunlar örnek tanımlardır; mevcut katalogda yoksa yönetici eklemelidir. Zorunlu alan boşsa kayıt tamamlanmaz. Sayı ve tarih alanlarını istendiği biçimde girin.')
h('Yönetici için tür ve alan tanımlama')
steps(['Belge Merkezi içinde Belge türlerini yönet düğmesini açın. Yeni tür oluştur seçimini yapın ve anlaşılır bir Tür adı yazın.', 'Alan ekle düğmesiyle gereken bilgileri tanımlayın. Alan etiketi kullanıcıya görünen addır; alan anahtarı şema içinde benzersiz kısa teknik addır.', 'Alan türünü seçin. Metin, uzun metin, sayı, tarih, seçim veya çoklu seçim gibi mevcut seçenekleri iş ihtiyacına göre kullanın. Seçim alanlarında seçenekleri açık yazın.', 'Gerçekten gerekli alanı zorunlu yapın. Hassas bilgileri denetim izinde gizleme seçeneğini değerlendirin. Türü etkinleştirip Türü ve şemayı kaydet düğmesine basın.'])
note('Eski kayıtlar', 'Şema değişikliği yeni bir şema sürümü oluşturur. Mevcut belgeler bağlı oldukları şemada kalır. Bir türü yeni belgelerde kullanılamaz yapmak geçmiş kaydı silmez. Aynı türü farklı isimlerle çoğaltmadan önce katalogda arayın.')
back()

chapter(14)
p('Belge numarası, bir kaydı dosya adından bağımsız tanımayı sağlar. Kod içindeki parçalar departman, tür, yıl veya sıra bilgisini gösterebilir. Ana kod ve alt kod ifadeleri bu yapıyı iş diliyle anlatır; sistemde ayrı bir klasör hiyerarşisi kurmak zorunda değilsiniz.')
h('Basit bir kodu okuma')
p('Örnek olarak IK-EGT-2026-0012 kodunu düşünün. IK departmanı, EGT eğitim türünü, 2026 yılı ve 0012 sıra numarasını ifade edebilir. TO-CZM-2026-0034 ise Teknik Ofis çizim kaydı için tasarlanmış başka bir biçim olabilir. Bu numaralar ancak ilgili şema ve etiket eşleştirmeleri tanımlanırsa bu şekilde üretilir; kuruluşunuzun varsayılan biçimi farklı olabilir.')
h('Yönetici için kod şeması')
steps(['Belge Merkezi içinde Belge kodlarını yönet düğmesini açın. Yeni kod şeması için ad ve belge türünü seçin.', 'Kod parçalarını Segment ekle ile oluşturun. Mevcut seçenekler sabit metin, belge türü, departman, UTC yıl ve sıradır. Tür ve departman için etiket ve kod eşleştirmelerini tanımlayın.', 'Parçaların sırasını, ayırıcıyı ve sıra basamağını belirleyin. Başlangıç sıra değeriyle eski numara bloklarını atlayabilirsiniz; sayaç geriye düşürülmez.', 'Manuel numara politikasını seçin. Kullanıcıya izin verilebilir, yalnız yetkili yöneticiye bırakılabilir veya yasaklanabilir. Gerekçe zorunluluğunu değerlendirin.', 'Kod şemasını kaydet düğmesine basın. Yeni belge formunda oluşacak biçimi kontrol edin.'])
h('Numara neden değiştirilmemelidir')
p('Verilen numara belge kimliği olarak korunur; şema güncellemek eski kayıtları yeniden numaralandırmaz. Aynı numara başka belgede tekrar kullanılamaz. Yeni dosya sürümü yüklemek, aynı kayda bağlı olduğu için yeni belge numarası üretme ihtiyacı değildir.')
note('Dikkat', 'Belge numarasının içindeki yıl, şema UTC yıl kullandığında bu kurala göre hesaplanır. Bir çizimin dış sistemdeki numarası farklıysa, kurumun uygun dinamik alanına yazın. Dosya adını değiştirerek kayıt numarasının da değiştiğini varsaymayın.')
back()

chapter(15)
p('Belge Kabul, gelen belgelerin kontrol edildiği ara çalışma alanıdır. Dosya henüz uygun türe veya departmana yerleştirilmemiş olabilir. Belge Merkezi aynı kaydı gösterebilir; ikinci bir dosya oluşturmak gerekmez.')
h('Gelen bir dosyayı kabul etme')
steps(['Sol menüden Belge Kabul ekranını açın. Birden fazla yetkili kabul alanı varsa üstteki seçimden doğru alanı seçin.', 'Yükleme yetkiniz varsa Taranmış belge yükle bölümündeki Dosya seç alanını kullanın. Türü ve bilgileri baştan girmek istiyorsanız “Tür ve belge bilgileriyle yükle” düğmesini seçin.', 'Yükleme tamamlanınca Kontrol / işleme bekleyen belgeler listesini takip edin. Başlığa tıklayıp kaydı açın.', 'Dosyanın okunabildiğini, belgenin kime ait olduğunu ve önerilen türün uygunluğunu kontrol edin. Sınıflandırma sonucu belgenin resmî olarak onaylandığı anlamına gelmez.'])
h('Yalnız belge erişiminiz varsa')
p('Ortak alanın bütün dosyalarına erişiminiz olmasa da uygun belge veya rol izniyle ilgili kabul kaydını görebilirsiniz. Bu görünüm yalnız yetkinizin kapsadığı belgeleri listeler. Alanın diğer dosyaları, yükleme ve yönlendirme ayarları size açılmaz. Belge başlığına tıklayarak, belge üzerinde size tanınan işlemleri yaparsınız.')
note('Atanma ve izin', 'Bir kişinin göreve atanması tek başına görüntüleme izni değildir. Atanma, uygun belge veya rol görüntüleme yetkisiyle birlikte erişimi etkiler; mevcut ret ve kurum politikaları uygulanmaya devam eder. Kabul alanının görünmemesi halinde tüm alanı herkese açmak yerine ilgili belge veya rol yetkisini kontrol edin.')
h('Gelen dosyanın kaynağı')
p('Tarama dosyaları kullanıcı yüklemesiyle gelir. Gmail ekleri ancak servis bu ortamda etkin, bağlı ve uygun yetkiyle kullanılıyorsa alınır. Gmail başlığının görünmesi bağlantının çalıştığını göstermez. Kapalı bağlantı için yeniden yükleme veya yöneticinin belirlediği mevcut kabul yolu kullanılmalıdır.')
back()

chapter(16)
p('Sınıflandırma, belge türü ve hedef için bir öneri üretir. Metnin okunabilirliği, kurallar ve kullanıcının hedefe yazma yetkisi sonucu etkiler. Düşük puanlı, okunamayan, gizli veya personelle ilgili kayıtlar kontrol bekleyebilir; bu durum belgenin kaybolduğu anlamına gelmez.')
h('Manuel kontrol ve yönlendirme')
steps(['Belge Kabul içinde bekleyen belgenin başlığını açın. İçeriği ve belge bilgilerini okuyun.', 'Yetkiniz varsa kaydın altındaki Doğrulanan belge türü alanında doğru türü seçin. Otomatik öneri yanlışsa düzeltin.', 'Hedef alanı seçin. Hedef listesi kullanabildiğiniz yükleme alanlarından oluşur. Personel belgesini uygun özel İK alanına; Teknik Ofis kaydını ilgili kontrollü teknik alana alın.', 'Türü doğrula ve yönlendir düğmesine basın. İşlemden sonra belge kabul listesinden düşer ve hedef alanda görünür. Aramayla hedefteki aynı belgeyi kontrol edin.'])
h('Kuralların kullanılması')
p('Kabul alanını yönetme yetkisi olan kullanıcı, Yönlendirme kuralları bölümünden tür başına hedef departman ortak alanını seçebilir. “Yeterli kural puanında otomatik yönlendir” seçeneği açık olsa bile güçlü eşleşme, okunmuş sayfalar ve hedefe yazma yetkisi koşulları sağlanmalıdır. Otomatik kurallar kişisel alana yönlendirme amacıyla kullanılmaz.')
p('Kuralları yeniden çalıştır düğmesi yeniden sınıflandırma denemesi yapar. Hedef izin hatasını bu düğmeye sürekli basarak aşamazsınız. Kuralı ve hedef alanın yetkisini alan sahibiyle kontrol edin.')
note('Erişim değişebilir', 'Belge taşındığında hedef alanın ve belgenin güncel erişim kuralları uygulanır. Kaydı eski kabul alanında görmüş olmak hedefte de aynı erişimin devam edeceği garantisi değildir. İş akışını sürdürecek kişilerin yetkisini yönlendirme öncesinde değerlendirin.')
note('İK örneği', 'Bir eğitim katılım formu “Diğer” olarak alınmış olabilir. İçeriği kontrol ederek doğru eğitim türüne geçirip özel İK alanına yönlendirin. Kişi bilgilerini herkese açık bir alana taşımayın.')
back()

chapter(17)
p('Belge erişimi tek bir düğmeyle belirlenmez. Kullanıcının rolü, birimi, alan üyeliği, özel belge izni, belgenin gizlilik seviyesi ve varsa açık ret kuralı birlikte değerlendirilir. Görüntüleme, indirme ve onaylama ayrı işlemlerdir.')
table(['Gizlilik etiketi','Kullanıcının kontrol etmesi gereken nokta'], [('Genel','Etiket tek başına şirket dışına açık paylaşım oluşturmaz.'),('Birim içi','Alan ve rol kapsamını da kontrol edin. Şirket içi alanda bu etiket tek başına departman sınırı kurmaz.'),('Kısıtlı','Uygun gizlilik yetkisi ve geçerli görüntüleme hakkı gerekir.'),('Gizli','Gizli belgeyi görme yetkisi ve kapsamı gerekir.'),('Çok gizli','En yüksek seviyeyi karşılayan özel yetki gerekir.')], [1.3,5.5])
h('Belgeye özel erişim verme')
steps(['Belge detayını açın. Yetkiniz varsa Erişim sekmesini seçin.', 'Doğru kullanıcıyı seçin. İş için gereken izinleri işaretleyin; yalnız okuyacak kişiye düzenleme veya onay izni vermeyin.', 'Belgenin gizlilik seviyesine uygun gizlilik yetkisini seçin. Geçici ihtiyaçta bitiş tarihi girin ve anlaşılır bir gerekçe yazın.', 'Erişim ver düğmesine basın. Gerekmediğinde izin kaydındaki Kaldır düğmesini kullanın.'])
note('Açık ret önceliklidir', 'Geçerli bir ret kuralı varsa başka rol veya özel izin bunu otomatik aşmaz. Süresi dolan izin veya vekalet de kullanılamaz. Kullanıcının bir belgeyi görebilmesi, ortak alanın bütün sıradan dosyalarına erişmesi anlamına gelmez.')
note('Güvenli tercih', 'İK personel kayıtları ve henüz paylaşılması istenmeyen teknik çalışma belgeleri için özel alan kullanın. Bir belgenin Onaylı olması erişim listesini kendiliğinden genişletmez. Taslakların gizlenmesini yalnız onay durumuna bırakmayın.')
back()

chapter(18)
p('Belge detayındaki sekmeler aynı kaydın farklı yönlerini gösterir. Önce doğru belge numarasını ve doğru dosya sürümünü kontrol edin. Sürüm seçilmişse önizleme eski içeriği gösterebilir; güncel kaydı okuduğunuzu varsaymayın.')
h('İçerik ve belge bilgileri')
p('Önizleme, dosya türü desteklenirse dosyayı gösterir. Dosya içeriğini açmak için indirme yetkisi gerekebilir. “Çıkarılan metni göster” bölümü işlenen metni açar. Tarama metninde harf veya rakam hatası olabilir; kritik değeri asıl dosyadan karşılaştırın. Belge bilgileri sekmesi başlık, tür, gizlilik, tarihler ve dinamik alanları içerir.')
p('Bilgileri düzenleme yetkiniz ve uygun belge durumu varsa, değişikliği yapıp Bilgileri kaydet düğmesine basın. “Metinden öner” destekleyici öneri sağlar; kaydetmeden önce alanları doğrulayın. Belge kabul tarihi ve son yayın tarihi gösterilebilir. Yayın tarihi erişimin bütün şirkete açık olduğu anlamına gelmez.')
h('İki belge arasında ilişki kurma')
steps(['İlişkiler sekmesini açın. Yönetme yetkiniz varsa “İlişkilendirilecek belgeyi ara” alanına başlık veya numaranın en az iki karakterini girin.', 'Belge ara düğmesine basın ve erişebildiğiniz sonuçlardan hedef belgeyi seçin.', 'İlişki türünü amacınıza uygun seçin. İlişki ekle düğmesiyle kaydedin. Ekranda kaynak ve hedefin doğru olduğunu kontrol edin.', 'Yanlış ilişki varsa yetkiniz dahilinde kaldırın. İlişki kurmak hedef belgeye yeni görüntüleme hakkı vermez.'])
note('Teknik Ofis örneği', 'Çizim kontrol tutanağını ilgili çizim kaydıyla ilişkilendirebilirsiniz. Böylece ikisini yeniden aramak yerine ilişkilerden geçiş yapılır. Yetkiniz olmayan teknik kayıt, sırf ilişkili olduğu için açılmaz.')
p('Saklama, Sürümler, Onay geçmişi, Görüşler ve Etkinlik sekmeleri sonraki bölümlerde açıklanır. Erişim ve bazı işlem sekmeleri yalnız gerekli belge yetkisi olan kullanıcıya görünür.')
back()

chapter(19)
p('İş akışı, belgenin hazırlıktan kurumsal onaya nasıl ilerleyeceğini belirler. Bazı türlerde inceleme ve teknik kontrol aşamaları vardır. Başka kayıtlarda daha kısa bir onay yolu kullanılabilir. Ekrandaki iş akışı, o belge için geçerli sırayı gösterir.')
h('Hazırlayan kullanıcı')
steps(['Dosyanın ve belge bilgilerinin doğru olduğunu kontrol edin. Metin işleme hatası varsa gerektiğinde önce çözün.', 'Belgeyi uygun düğmeyle İncelemeye gönder veya Onaya gönder yolundan ilerletin. Düğmenin adı belgenin iş akışına göre değişir.', 'Gönderimden sonra durum etiketini ve Onay geçmişi sekmesini kontrol edin. İade olursa gerekçeyi okuyup istenen düzeltmeyi yapın.'])
h('İnceleyen ve kontrol eden kullanıcı')
p('Belgeyi açıp asıl içeriği okuyun. Görüşler bölümünde açıklama bırakabilirsiniz. İş akışının uygun adımında Havale et belgeyi sonraki aşamaya geçirir. Teknik kontrol görevi varsa Kontrol edildi düğmesi süreci ilerletir. Eksik varsa İade et kullanın ve hazırlayanın neyi düzeltmesi gerektiğini açık yazın.')
h('Nihai onaylayan kullanıcı')
p('Onayla düğmesi ancak yetki ve durum uygunsa görünür. Son dosya sürümünü, bilgilerdeki değişiklikleri ve önceki görüşleri kontrol ettikten sonra karar verin. Reddet, İade et ve Onayla aynı anlamda değildir. İade düzeltme beklediğinizi, ret ise mevcut sunuma olumlu karar vermediğinizi kayda geçirir. Gerekçeyi anlaşılır yazın.')
note('Görev ayrılığı', 'Görev ayrılığı etkin olan iş akışında belgeyi hazırlayan kişi nihai onayı veremez. Bir kişinin birden fazla rolü olması bu kontrolü otomatik kaldırmaz. Yönetici rol adı, nihai onay yapma hakkının her koşulda mevcut olduğu anlamına gelmez.')
note('Beklenen sonuç', 'Karar, kişi ve zaman bilgisiyle geçmişe eklenir. Onaylı sürüm işaretlenir. Onay belgenin şirketteki herkes tarafından görüleceği veya dışarıda paylaşılacağı anlamına gelmez.')
back()

chapter(20)
p('Görev atama, aynı belge üzerinde kimin çalışacağını belirler. Havale, belgeyi iş akışında sonraki adıma geçirir. Departmana yönlendirme ise belgenin çalışma alanını değiştirir. Hangi sonuca ihtiyacınız olduğunu seçmeden önce bu ayrımı yapın.')
h('Görev atama')
steps(['Belge detayında Görev ata düğmesini açın.', 'Görevi üstlenecek kişi listesinden uygun kişiyi seçin. Liste, belgeyi görebilecek adaylarla sınırlıdır.', 'Gereken açıklamayı yazın ve işlemi tamamlayın. Atama bilgisini üstteki görevli etiketinden ve Onay geçmişi bölümünden kontrol edin.'])
p('Listede istediğiniz kişi yoksa, onun hesabını yeniden oluşturmak veya bütün alanı şirket içine açmak çözüm değildir. Belge erişimi, birim rolü, gizlilik ve geçerlilik tarihlerini kontrol ettirin. Atama tek başına görüntüleme izni yaratmaz; görüntüleme rolü veya belgeye özel izin gerekir.')
h('Havale ve departmana yönlendirme')
p('Havale et düğmesiyle sonraki iş akışı adımına geçerken, gerekiyorsa bir görevli seçebilirsiniz. Belirli kişi seçilmemişse o adımdaki yetkililer işi görebilir. Departmana yönlendir düğmesinde ise hedefi ve gerekçeyi belirtirsiniz. Bu işlem için belge üzerinde departmana yönlendirme yetkisi gerekir. Hedef, etkin ve açık bir departman ortak alanı olmalıdır. Belge hedefte taslak olarak başlar; görevli ve iş akışı adımı sıfırlanır, hedefin erişim ve süreç kuralları yeniden uygulanır.')
note('Belge Kabul için fark', 'Yalnız bir kabul kaydını görme izniniz varsa, kayıt başlığından sizin belge işlemleriniz açılır. Bu durum bütün kabul alanına yükleme, kuralları yönetme veya tüm kayıtları yönlendirme izni vermez.')
note('Teknik Ofis örneği', 'Bir çizim kontrol kaydı teknik incelemeyi yapacak çalışana atanır. İnceleme bitince havale edilir. Belge yanlış departmanda açılmışsa, ayrı olarak uygun teknik alana yönlendirme yapılabilir. Birbirinin yerine bu işlemleri kullanmayın.')
back()

chapter(21)
p('Dosya sürümü, aynı belgeye yüklenen dosyanın belirli bir kopyasıdır. Revizyon ise onaylı bir belge için değişiklik sürecinin yeniden başlatılmasıdır. Yeni sürüm yüklemek, eski dosyayı üzerine yazarak kaybetmek anlamına gelmez.')
h('Yeni dosya sürümü ekleme')
steps(['Değiştirilmiş dosyayı bilgisayarınızda hazırlayın. Belgeyi yeniden bağımsız kayıt olarak yüklemek yerine mevcut kaydı açın.', 'Yetkiniz ve durum uygunsa Yeni sürüm düğmesine basın. Dosyayı seçip Sürümü yükle ve işle düğmesiyle gönderin.', 'Sürümler sekmesinde yeni sıra numarasını, dosya adını, ekleyen kişiyi ve zamanı kontrol edin. Önceki dosya sürümleri listede korunur.', 'İşleme durumunun tamamlanmasını bekleyin. Gerekli iş akışına tekrar gönderin; yeni dosyanın yüklenmesi kurumsal onay değildir.'])
h('Onaylı belgeyi değiştirme')
p('İş akışına bağlı onaylı belge doğrudan değiştirilmez. Revizyon oluştur düğmesinden değişikliğin nedenini yazın. Revizyon sürecinde yeni dosya ve bilgiler üzerinde çalışılır. Önceki onaylı sürüm, Sürümler bölümünde korunur. Güncel çalışma sürümü ile Onaylı sürüm aynı olmayabilir; kullanılacak kopyanın etiketini kontrol edin.')
h('Eski sürümü okuma veya kullanma')
p('Sürümler sekmesindeki Görüntüle düğmesi o sürümü açar. İndir, seçilen sürümün dosyasını alır. Uygun düzenleme yetkisi ve durum varsa “Bu sürümden taslak oluştur” eski içerikten yeni çalışma sürümü üretir; eski onay geçmişini silmez veya geçmişi geriye yazmaz. Sürüm bilgileri ve dosya doğrulama bölümünde dosya özeti de gösterilir.')
note('Teknik Ofis örneği', 'Çizimde bir ölçü düzeltildiğinde eski çizimi silmek yerine revizyon açın. Yeni PDF yeni sürüm olur. Önceki onaylı çizim, yeni dosya tekrar onaylanana kadar geçmişte açıkça ayırt edilir. Hangi kopyanın kullanılacağını kurumun teknik yayın sürecine göre belirleyin.')
h('İptal kayıt arşivi ve taslak silme')
p('Yetkiniz varsa İptal et düğmesini açıp gerekçeyi yazın. Arşivle, kaydı Kayıt arşivi görünümüne alır; Arşivden çıkar uygun yetki ve durumda yeniden kullanılabilir. Taslağı sil yalnız uygun taslak kaydı için kullanılır. Önce doğru belge numarasını kontrol edin. Bu işlemler, saklama politikasına göre fiziksel dosya imhası değildir ve birbiri yerine kullanılmamalıdır.')
back()

chapter(22)
p('Arama, bulma yetkiniz olan kayıtlar üzerinde çalışır. Başka bir çalışanın görebildiği belge sizin sonuçlarınızda görünmeyebilir. Bir sonuç bulamamak belgenin hiç bulunmadığının kesin kanıtı değildir.')
h('Başlık numara veya içerikten bulma')
steps(['Belge Merkezi içinde üst arama alanına başlığın bir kısmını, belge numarasını veya içerikteki belirgin bir kelimeyi yazın.', 'Belge türü, ortak alan ve uygun görünümde Durum filtresini kullanarak sonuçları daraltın.', 'İçerik araması sonuç verdiğinde görünen sayfa ve kısa metin parçasını kontrol edin. Belgeyi açınca asıl dosyadaki bilgiyi karşılaştırın.', 'Sonuç yoksa yazımı sadeleştirin ve filtreleri temizleyin. Arşivli veya iptal edilmiş kayıt için Kayıt arşivi görünümüne geçin.'])
h('Gelişmiş filtreler')
p('Gelişmiş filtrelerde belge sahibi, departman, firma, etiket, tarih ve gizlilik gibi mevcut alanları kullanabilirsiniz. Proje filtresi eski kayıtlarda tutulan proje bilgisini arayabilir; bu, yeni yükleme formunda Proje alanı bulunduğu anlamına gelmez. Filtreleri uygula ile sonuçları güncelleyin. Başlangıç ve bitiş tarihini karıştırmayın.')
p('Dinamik alan filtresi için ilgili türü seçin. Filtre, belirtilen şemaya bağlı belgelerde tam değer eşleşmesi yapar. Eski bir şema sürümüne bağlı kayıt, yeni şema için girilen dinamik alan filtresine uymayabilir. Boş filtre alanı bütün kayıtlarda boş değer aramaz; filtreye katılmaz.')
h('Envanteri indirme')
p('Envanteri indir düğmesi görebildiğiniz belgelerin listesini okunabilir bir PDF tablo olarak verir: belge no, başlık, tür, ortak alan, durum, gizlilik, tarihler ve güncel sürüm. Bu, belge dosyalarının toplu indirildiği veya tam yedek alındığı anlamına gelmez; tek bir belgenin dosyası için belge satırındaki İndir düğmesini kullanın.')
note('İK örneği', '2026 eğitim kayıtlarını tür ve tarih aralığıyla arayın. Bir çalışanın adını içerikte ararken metin çıkarımının tamamlanmış olduğundan emin olun. OCR hatası varsa numara veya başlıkla ikinci bir arama yapın.')
back()

chapter(23)
p('Görüşler, belge hakkında insanlar tarafından yazılan açıklamalardır. Onay geçmişi, iş akışı kararlarını gösterir. Etkinlik, belge veya alanda yapılan işlemlerin denetim kaydıdır. Bildirim ise bir görevi veya değişikliği haber verir. Bu dört bilgi birbirinin yerine geçmez.')
h('Not veya görüş ekleme')
steps(['Belge detayında Görüşler sekmesini açın. Yetkiniz varsa Not alanına açıklamayı yazın.', 'İnceleme yetkiniz varsa ve resmî görüş gerekiyorsa “Resmi görüş olarak kaydet” seçimini yapın. Not ekle veya Görüş bildir düğmesiyle kaydedin.', 'Açıklamayı belgedeki sorunla ilişkilendirin. “Yanlış” yerine “İkinci sayfadaki eğitim tarihi, üst bilgideki tarihle farklı; düzeltiniz” gibi bir cümle kullanın.'])
h('Geçmişi inceleme')
p('Onay geçmişi kararın kim tarafından, ne zaman ve hangi sürüm için verildiğini gösterir. Vekaleten yapılan işlem bu bilgiyle işaretlenebilir. Etkinlik sekmesi yalnız gerekli geçmiş görüntüleme yetkisi varsa açılır. Alanın Etkinlik sekmesinde başarılı, reddedilmiş veya başarısız kayıtları sonuç filtresiyle inceleyebilirsiniz. Daha Eski Kayıtları Yükle düğmesiyle önceki kayıtları açın.')
p('Denetim kaydı normal kullanıcı tarafından serbestçe düzenlenen bir not değildir. Kuruluşa özgü ayrıcalıklı hesap politikaları bulunabilir; bütün hesapların her işlem için aynı denetim davranışını taşıdığını varsaymayın. Hassas dinamik alan değeri, tür tanımındaki seçenek doğrultusunda denetim izinde gizlenebilir; bu seçenek belgenin kendisini herkese açmaz.')
h('Bildirimler')
p('Zil simgesinden Bildirimler penceresini açın. Bildirimi okuyup ilgili belgeye geçin. Tercihler bölümünde mevcut bildirim seçeneklerini düzenleyip kaydedin. Yalnız erişebildiğiniz belgelere ait bildirimler gösterilir. Bildirimin görülmesi, belgenin görevini tamamladığınız veya onay verdiğiniz anlamına gelmez; işlemi belgenin içinde yapın.')
back()

chapter(24)
p('Saklama politikası, bir türün ne kadar süre ve hangi başlangıç tarihine göre korunacağını tanımlar. Bu kılavuz herhangi bir belge türüne yasal süre atamaz. Kurumun onaylı süreleri netleşmeden örnek süreleri gerçek personel veya teknik belgeye uygulamayın.')
h('Politika tanımlama ve belgeye bağlama')
steps(['Yetkili yönetici, Belge Merkezi içindeki Saklama politikalarını yönet ekranında türü ve politika adını seçer.', 'Süre başlangıcını, süreli inceleme veya süresiz saklama yaklaşımını ve farklı onaylayan sayısını tanımlar. Yeni bağlama için etkin seçimini kontrol edip Politikayı kaydet düğmesini kullanır.', 'Belgede Saklama sekmesini açan yetkili kişi, uygun etkin politika sürümünü seçer ve bağlantı gerekçesini yazar.', 'Belgenin saklama değerlendirmesinde başlangıç ve süre sonunu kontrol eder. Gerekli tarih eksikse değerlendirme tamamlanmayabilir. Politika değişikliği eski bağlantıları kendiliğinden güncellemez.'])
h('Kilit ve inceleme')
p('Saklama kilidi veya hukuki saklama gerektiren bir kayıt, süre dolduğu için kendiliğinden kaldırılmamalıdır. Yetkili alan sahibi belge bilgilerinden saklama kilidi koyabilir veya kaldırabilir. Bu işleme gerekçeyi kurumunuzun sürecine göre kaydedin. Saklama aday raporu yalnız erişebildiğiniz kayıtların salt okunur değerlendirmesidir; aday olmak imha izni değildir.')
p('İmha incelemesi bir talep ve farklı kişilerin onayını gerektirir. Talep sahibi kendisini gerekli bağımsız onaylardan biri gibi sayamaz. Politika en az iki farklı onaylayan isteyebilir; vekalet ikinci kişi yerine geçmez. O andaki belge yetkisi ve kilit koşulları yeniden değerlendirilir.')
note('Bu sürümde fiziksel imha kapalıdır', 'Politika, aday raporu ve inceleme onayı belgeyi, dosya sürümlerini veya sağlayıcı yedeklerini fiziksel olarak silmez. İnceleme kanıtı bir gerçek imha tutanağı değildir. Arşivle, İptal et, Taslağı sil ve saklama incelemesini aynı işlem gibi düşünmeyin.')
back()

chapter(25)
p('Aşağıdaki örnekler, bir İK çalışanının basit belge işlerini gösterir. Gerçek kişisel veriyle denemeden önce örnek dosyalarla çalışın. Eğitim duyurusu ile kişiye ait evrakın erişim ihtiyacı aynı değildir.')
h('Eğitim katılım tutanağı')
steps(['Bilgisayarınızda hazırlanan veya taranan katılım tutanağını kontrol edin. Okunmayan imza veya tarih varsa dosyayı yüklemeden düzeltin.', 'Özel İK alanını seçip Belge Yükle yolunu açın. Kurumda tanımlı uygun türü seçin. Başlığı “2026 Ekim Uyum Eğitimi Katılım Tutanağı” gibi açıklayıcı yazın.', 'Tür için tanımlanmış eğitim tarihi ve eğitim adı gibi dinamik alanları doldurun. Gizlilik ve erişimi içerikteki kişi bilgisine göre seçin.', 'İşleme tamamlanınca önizleme ve belge bilgilerini kontrol edin. Belgeyi incelemeye gönderin. Yetkili İK çalışanı görüş ekleyip sonraki aşamaya havale eder; nihai yetkili kararını verir.', 'Bir tarih düzeltmesi gerekiyorsa onaylı kayıtta revizyon oluşturun. Yeni dosyayı aynı belgeye ekleyin. Önceki sürümü silmeyin.'])
h('Kabul alanından İK kontrolüne gelen evrak')
p('İK çalışanı kabul alanının bütün dosyalarına üye olmayabilir. Belgeye uygun görüntüleme ve işlem yetkisi verilmişse ilgili kayıt Belge Kabul içinde görünür. Çalışan başlığa tıklayıp içeriği inceler; yalnız belge erişimi bütün kabul alanının kurallarını yönetme hakkı vermez. Dosyanın doğru özel İK alanına yönlendirilmesini yetkili kabul sorumlusu tamamlar.')
h('Genel eğitim duyurusu')
p('Kişi listesi içermeyen bir eğitim duyurusu geniş şirket erişimi için uygun olabilir. Yine de onay durumunu ve hedef alanı ayrı kontrol edin. Şirket içi alana konan uygun seviyedeki taslakları başkaları görebilir. Henüz paylaşılmaması gereken taslağı önce özel çalışma alanında tutun. Onaydan sonra kurumunuzun belirlediği kontrollü paylaşım işlemini uygulayın.')
note('Son kontrol', 'Doğru tür, doğru alan, doğru gizlilik, doğru dosya sürümü ve uygun iş akışı tamamlanmış mı? İK evrakını sadece kolay bulunması için herkese açık hale getirmeyin.')
back()

chapter(26)
p('Teknik Ofis örneklerinde dosyanın teknik içeriği, kurumun mühendislik kontrol ve onay düzenine göre hazırlanır. FileHub teknik hesabı doğrulayan bir mühendislik yazılımı değildir; kayıtları, dosyaları ve süreç kanıtını yönetir.')
h('Hat kesimi çizim kontrol kaydı')
steps(['Bilgisayarınızdaki çizim veya kontrol tutanağının doğru dosya olduğunu kontrol edin. Belge yükleme formunun desteklediği türü kullanın; desteklenmeyen çizim dosyasını sırf PDF uzantısı vererek göndermeyin.', 'Özel Teknik Ofis çalışma alanında belge yükleyin. Kurumda tanımlı “Çizim Kontrol Tutanağı” gibi uygun türü seçin.', 'Hat kesimi, dış çizim numarası ve disiplin gibi tanımlanmış dinamik alanları doldurun. Belge numarası ile dış çizim numarasının farklı olabileceğini unutmayın.', 'Belgeyi iş akışına gönderin. Teknik inceleme çalışanı ölçü, tarih ve dosya ilişkilerini okuyup gerekli görüşü yazar.', 'Eksik varsa İade et ile açık gerekçe verin. Hazırlayan düzeltir. Teknik kontrol ve nihai onay adımları tanımlı sırayla tamamlanır.'])
h('Düzeltme ve önceki sürümü bulma')
p('Onaylanan çizimde istasyon adı değişecekse, Revizyon oluştur ile gerekçeyi yazın. Düzeltilen PDF yeni dosya sürümü olarak eklenir. Güncel çalışma sürümünün henüz onaylı olmayabileceğini ekip arkadaşınıza belirtin. Sürümler sekmesinden önceki onaylı sürüm ve yeni taslak ayrı ayrı açılabilir.')
h('İlgili teknik belgeleri bir arada kullanma')
p('Bir kontrol tutanağını ilgili çizim kaydıyla İlişkiler bölümünden bağlayın. Bir hat kesimine ait kayıtları tür ve departman filtreleriyle bulun. Hat kesimi dinamik alan olarak tanımlıysa, ilgili şema ve tam değer filtresiyle sonuçları daraltın. Çizim ilişkisi, yetkisiz kişiye gizli belgeyi açmaz.')
note('Teslim için ayrı karar', 'ZIP paketi almak veya dosya indirmek, teknik yayının onayını vermez. Dış paylaşıma yalnız kurumun izin verdiği içerik alınmalıdır. Taslak çalışma dosyaları ve kurum içi görüşler teslim alanında yanlışlıkla dolaşıma çıkmamalıdır.')
back()

chapter(27)
p('Bu bölüm sistem yöneticileri içindir. Kullanıcı yönetmek, hesabın durumunu ve platform sınırlarını belirler. Bir kullanıcının bütün belgeleri görebilmesi veya her iş akışını onaylayabilmesi için ayrıca belge erişim kuralları değerlendirilir.')
h('Kullanıcı hesabını yönetme')
steps(['Kullanıcılar ekranında doğru kişiyi bulun. Detay düğmesiyle hesap, kota, oturum ve sıfırlama geçmişini inceleyin.', 'Yeni kullanıcı gerekiyorsa mevcut kullanıcı oluşturma formunu kullanın. Doğru kullanıcı adı ve ad bilgilerini girin. Geçici giriş bilgisini yalnız ilgili kişiye güvenli kanaldan iletin.', 'Yerel hesap parola unutmuşsa Parolayı sıfırla işlemini kullanın. Tek kullanımlık kodu gösterildiği anda güvenle alın ve ilgili kullanıcıya iletin.', 'İşten ayrılma veya hesap riski durumunda Devre dışı bırak işlemini değerlendirin. Güvenli sil, hesabı devre dışı bırakıp kişisel bilgileri maskeler ve oturumları kapatır; sıradan bir isim düzeltmesi için kullanmayın.'])
h('Kota ve platform politikaları')
p('Kullanıcı detayında Kullanıcı kotası alanından ihtiyaca uygun değer belirlenebilir. Ayarlar içinde oturum süresi, dosya sınırı, eşzamanlı yükleme, kullanıcı başına alan limiti ve depolama uyarı eşikleri bulunur. Dış paylaşım, arşiv işleri ve görev ayrılığı da platform politikalarıdır. Sistem Ayarlarını Kaydet düğmesiyle değişiklikleri uygulayın.')
note('ERP hesabı', 'ERP tarafından yönetilen hesapların parolası FileHub içinden yönetilmez. ERP kimliği ve bağlantı sorununu kuruluşun ERP sorumlusuyla çözün. Sorunu aşmak için aynı kişiye gereksiz ikinci hesap açmayın.')
h('Sistem Durumu ekranı')
p('Sistem Durumu, depolama ve servis durumunu takip etmek için kullanılır. Bir hizmetin erişilebilir olması bütün belge işlerinin başarıyla tamamlandığı anlamına gelmez. İşleme hataları için Belge işleme, paket hataları için Arşivler ekranını ayrıca kontrol edin. Hizmet ayarı veya bakım değişikliğinde teknik işletim ekibiyle koordineli çalışın.')
back()

chapter(28)
p('Roller ve Yetkiler ekranı, belge yönetiminin izin düzenini kurar. Alan rolüyle belge rolünü karıştırmayın. Alan üyeliği sıradan dosyalarda yetki verir; bu ekrandaki belge izinleri, birim ve gizlilik kapsamıyla birlikte değerlendirilir.')
h('Birim rol ve atama sırası')
steps(['Birimler sekmesinde kurumun İK ve Teknik Ofis gibi birimlerini kontrol edin. Gerekiyorsa birim ekleyin veya Departman alanlarını eşle işlemini kullanın.', 'Roller sekmesinde Yeni rol seçin. Anlaşılır ad, rol anahtarı ve gizlilik yetkisi belirleyin. Her izin için gerekli kapsamı seçin; verilmemesi gereken izni açık bırakmayın.', 'Atamalar sekmesinde kullanıcıyı, rolü ve birimi seçin. Geçici görevde başlangıç ve bitiş tarihini belirleyin, gerekçe yazın ve Rol ata düğmesine basın.', 'İstisnalar sekmesini yalnız özel ihtiyaçta kullanın. İzin ver veya Reddet etkisini, kapsamı ve tarihlerini dikkatle seçin. Açık ret, başka kaynaktan gelen izni kapatabilir.'])
h('İş akışı tanımlama')
p('İş akışları sekmesinde yeni akış oluşturabilir veya mevcut akışı seçebilirsiniz. Belge türü ve birim kapsamını belirleyin. Adımlar inceleme, teknik kontrol ve nihai onay gibi mevcut türlerle tanımlanır. Adım adı kullanıcıya ne yapacağını anlatmalıdır. Beklenen rol seçimi iş sorumluluğunu açıklar; gerçek işlem yine kullanıcının izinleri ve belge durumu üzerinden denetlenir.')
p('Akışı kaydettikten sonra örnek belgeyle sırayı kontrol edin. Yanlış veya eksik rol atamasını, herkesin bütün belgeleri göreceği bir kurum geneli izinle düzeltmeyin. Önce birim, kapsam ve gizlilik seviyesini inceleyin. Görev ayrılığı etkinse hazırlayanın nihai onayı engellenir.')
note('Pratik örnek', 'Teknik Ofis Hazırlayan, Teknik İnceleyen ve Nihai Onaylayan gibi adlar anlaşılır bir görev düzeni sağlayabilir. Bunlar örnek rol adlarıdır; tanımlanmadan sistemde hazır olduklarını varsaymayın. İK süreçlerinde de aynı mantıkla kurumun kendi sorumluları belirlenir.')
back()

chapter(29)
p('Vekalet, bir çalışanın tanımlı rolünü belirli tarihler arasında başka bir çalışanın kullanmasıdır. Yetkiyi kalıcı ve sınırsız devretmek değildir. Tarih, kapsam ve gerekçe kontrol edilmelidir.')
h('Vekalet verme')
steps(['Hesap adınızdan Ayarlar ekranını açın. Rollerim ve vekalet bölümünde size ait kullanılabilir rolleri inceleyin.', 'Devredilecek rolü, vekil kullanıcıyı, başlangıç ve bitiş tarihlerini seçin. İzin, görevlendirme veya başka bir gerekçeyi açık yazın.', 'Mevcut formun kaydetme işlemiyle vekaleti oluşturun. Verilen vekalet listesinden kişiyi ve bitiş tarihini doğrulayın. Gerekmediğinde iptal edin.', 'Sistem yöneticisi gerektiğinde Roller ve Yetkiler içindeki Vekaletler sekmesinden kayıtları yönetir.'])
p('Vekil, yalnız geçerli vekaletin sağladığı işlemleri yapabilir. Kendi izinlerinden veya vekalet kapsamından daha geniş hak elde ettiğini varsaymamalıdır. Vekaleten yapılan iş akışı kararları bu bilgiyle kaydedilebilir. Saklama incelemesinde aynı kişi adına vekalet kullanılması, gerekli ikinci bağımsız kişi koşulunu tamamlamaz.')
h('Gmail ve yapay zekâ özellikleri')
p('Ayarlar, ortamda Gmail belge kabul ve AI sözleşme incelemesinin kapalı, bağlı veya hazır olmadığını gösterebilir. Gmail ancak etkin ve sunucuda yapılandırılmış bağlantıyla kullanılır. Gmail eklerini al ve işle düğmesi aktif olduğunda yetkili kişi kabul eklerini alabilir. “Bu ekran açıkken her dakika otomatik kontrol et” seçimi sürekli arka plan alımıyla aynı değildir.')
p('AI sözleşme incelemesi ve AI sınıflandırması da uygun ortam ayarı, bağlantı ve yetki ister. Kapalı özelliği kullanmak için kişisel anahtar veya parola aramayın. Yapay zekâ çıktısını karar yerine geçirmeyin; öneriyi asıl dosyayla karşılaştırın. Bu özellikler devre dışı olsa da temel dosya yükleme, belge kaydı ve yetkili iş akışı kullanılabilir.')
back()

chapter(30)
p('Sorun yaşadığınızda önce hesabı, görünümü, filtreleri ve hata mesajını kontrol edin. Aynı işlemi farklı alanlarda tekrar ederek çözmeye çalışmak yanlış kayıt veya fazla paylaşım oluşturabilir.')
h('Belge görünmüyor veya açılmıyor')
p('Doğru hesapla giriş yaptığınızı kontrol edin. Arama ve filtreleri temizleyin; Belge Merkezi, Bana atananlar ve Kayıt arşivi görünümlerine bakın. Kabulden yönlendirildiyse hedef alanda arayın. İzin süresi dolmuş veya gizlilik seviyesi yetersiz olabilir. Kapalı alan, normal dosya erişimini ve belge yazma işlemlerini engeller; geçerli belge izni varsa Belge Merkezi kaydı salt okunur görülebilir. Görev atanmış olması tek başına izin değildir. Yöneticinize belge numarası ve gerekli işinizi bildirerek belgeye özel ya da uygun birim rolü kontrolü isteyin.')
h('Belge türü bulunmuyor veya form kaydedilmiyor')
p('Tür kutusuna daha kısa ve belirgin bir kelime yazın. Katalogda tür yoksa veya yeni kullanıma kapalıysa yöneticiye haber verin. Serbest metinle yeni tür oluşturulmaz. Kaydetme sorunu varsa zorunlu dinamik alan, tarih biçimi, numara politikası ve dosya boyutunu kontrol edin. Başka kullanıcı aynı kaydı güncellediyse yenileyip güncel bilgiler üzerinden tekrar işlem yapın.')
h('Metin işleme tamamlanmıyor')
p('Belge işleme görünümünde durumu okuyun. Sunucu işleme modunda iş arka planda devam eder; tarayıcı modunda sekmeyi açık tutmanız gerekebilir. Hata varsa uygun yetkiyle İşle veya kabulde Metni işle düğmesini kullanın. Aktif işlem veya zararlı dosya için yeniden başlatma engellenebilir. Tarama okunaksızsa daha net kopya hazırlayın. Taramadan çıkan metindeki sayı ve isimleri asıl dosyadan kontrol edin.')
h('Onay düğmesi veya hedef alan yok')
p('Belgenin doğru iş akışı aşamasında olduğuna bakın. Rol, birim, gizlilik, görev ayrılığı veya kilit işlemi engelleyebilir. Belge Kabul listesinden yönlendirmede hedef için yükleme yetkisi gerekir. Detay penceresindeki Departmana yönlendir işlemi ise belge üzerindeki ayrı yönlendirme yetkisiyle değerlendirilir. Tüm alanı açmak yerine ilgili işlem yetkisini kontrol ettirin.')
note('Destek talebi', 'Hata mesajı, işlem saati, belge numarası veya alan adı, yaptığınız son adım ve dosya boyutunu paylaşın. Parola, sıfırlama kodu, gizli içerik veya başka kişilerin belgelerini talebe eklemeyin. Gerekli ekran görüntüsünde kişisel bilgileri kapatın.')
back()

chapter(31)
h('İşleme başlamadan önce')
steps(['Doğru hesapta ve doğru alanda mıyım?', 'Bu dosya sıradan dosya mı, yoksa numara, sürüm veya onay gerektiren belge mi?', 'Belgenin türü, erişecek kişiler ve gizlilik seviyesi doğru mu?', 'Benzer kayıt zaten var mı; yeni belge yerine yeni sürüm mü eklemeliyim?'])
h('İşlemden sonra')
steps(['Yükleme tamamlandı mı ve içerik doğru mu?', 'Belge bilgileri ve dinamik alanlar doğru kaydedildi mi?', 'İş akışı durumu, görevli ve gereken sonraki adım açık mı?', 'Doğru sürümün etiketini kontrol ettim mi; paylaştığım kopya gerçekten paylaşmaya uygun mu?'])
table(['Terim','Günlük karşılığı'], [('Belge kaydı','Dosya ile birlikte tutulan kimlik ve süreç bilgileri'),('Dinamik alan','Belge türüne özel ek bilgi kutusu'),('Şema','Bir türün alanlarının veya kod biçiminin tanımı'),('Sürüm','Aynı kayda ait belirli dosya kopyası'),('Revizyon','Onaylı belge üzerinde yeni değişiklik süreci'),('Gizlilik yetkisi','Kullanıcının karşılayabildiği belge gizlilik seviyesi'),('Vekalet','Bir rolün belirli sürede başka kişi tarafından kullanılması'),('OCR','Taramadaki yazının aranabilir metne çevrilmesi'),('ZIP arşivi','Dosyaları tek indirilebilir pakette toplama'),('Saklama kilidi','Saklama kararlarında ayrıca korunması gereken kayıt işareti')], [1.65,5.15])
p('Bir karar belirsizse işlemi durdurup alan sahibine veya ilgili süreç sorumlusuna sorun. Doğru yetkiyle çalışmak, belgenin hangi kopyasının geçerli olduğunu ve kimin sıradaki işi yapacağını açık tutar.')
back()

chapter(32)
p('Bu ekran örnekleri yerel uygulamada, örnek kayıtlarla çalışan normal bir şirket kullanıcısını gösterir. Kendi ekranınızda yetkinize ve kayıtlarınıza göre farklı sayı ve düğmeler görebilirsiniz. Ekran örneklerini önceki adımların yerine değil, doğru ekranı tanımak için kullanın.')
h('Belge Merkezi ekranını tanıma')
picture = doc.add_paragraph().add_run().add_picture(str(ROOT / 'docs/user-guide/assets/merkez-ik-teknik.png'), width=Inches(6.4))
picture._inline.docPr.set('descr', 'Belge Merkezi ekranında Belge Yükle düğmesi ile Tüm belgeler Onay kuyruğu Bana atananlar Belge işleme ve Kayıt arşivi görünümleri')
p('Belge Yükle düğmesi sağ üsttedir. Alt sıradaki Tüm belgeler, Onay kuyruğu, Bana atananlar, Belge işleme ve Kayıt arşivi seçenekleri farklı işlere götürür. Sayaçların sıfır olması, hesabın o görünümünde bekleyen kayıt bulunmadığını gösterir; başka çalışanların kayıtlarının da boş olduğunu kanıtlamaz.')
p('Kısa alıştırma olarak Bana atananlar görünümüne geçin. Bir kayıt varsa başlığına tıklayın; yoksa Tüm belgeler görünümüne dönün. Belgenin durumunu ve dosya işleme durumunu ayrı ayrı okuyun. “Aranabilir” ile “Onaylı” aynı bilgi değildir.')
back()
doc.add_page_break()
doc.add_heading('Belge Kabul içinde sınırlı belge erişimini tanıma', 1)
picture = doc.add_paragraph().add_run().add_picture(str(ROOT / 'docs/user-guide/assets/kabul-yetkili-kayit.png'), width=Inches(6.8))
picture._inline.docPr.set('descr', 'Belge Kabul ekranında yalnız izinli İK oryantasyon kontrol listesi ve bu kullanıcıya alanın diğer dosyaları ile yükleme ve yönlendirme ayarlarının açılmadığını açıklayan bilgi')
p('Bu kullanıcıya bir İK oryantasyon kaydı görünür. Açıklama satırı, alanın bütün dosyalarının ve yönlendirme ayarlarının açılmadığını belirtir. Ekranda yükleme ve kural yönetim panelleri yoktur. Bu bir eksik ekran değildir; kullanıcıya yalnız gerekli belge erişimi verilmiştir.')
steps(['Belge Kabul içinde görünen açıklamayı okuyun.', 'İK yeni çalışan oryantasyon kontrol listesi başlığına tıklayın. Detay penceresinde kendi yetkinize uygun düğmeleri kontrol edin.', 'Daha fazla belge görmeniz gerektiğini düşünüyorsanız kabul alanını herkese açmayı istemek yerine, ilgili belgenin ve rol kapsamınızın kontrolünü isteyin.'])
note('Alıştırmanın sonucu', 'Çalışan, görmesi gereken kabul kaydına ulaşır. Aynı anda alanın ilgisiz belgelerine, yükleme işlevine veya kurallarına erişmez. Görüntüleme izni daha sonra kaldırılır veya süresi dolarsa sonraki taleplerde erişim yeniden denetlenir.')
back()
doc.add_page_break()
doc.add_heading('Teknik belge yükleme formunu tanıma', 1)
picture_paragraph = doc.add_paragraph(); picture_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
picture = picture_paragraph.add_run().add_picture(str(ROOT / 'docs/user-guide/assets/yukleme-teknik.png'), width=Inches(5.4))
picture._inline.docPr.set('descr', 'Demiryolu hat ölçüm raporu yükleme formunda aramalı belge türü ve bu türe tanımlanmış Hat kesimi Kilometre bilgisi Ölçüm tarihi alanları')
p('“Demiryolu hat ölçüm raporu” türü bu örnek için tanımlanmıştır. Hat kesimi, kilometre bilgisi ve ölçüm tarihi bu türe ait ek alanlardır. Proje adlı ayrı bir yükleme alanı yoktur. Ayrıntılı yükleme adımları 12. bölümde yer alır.')
note('Hatırlatma', 'Yükle ve işle dosyayı kayıtlı belge olarak alır. Metnin aranabilir olması belgenin onaylandığı anlamına gelmez.')
back()

footer = section.footer.paragraphs[0]
footer.alignment = WD_ALIGN_PARAGRAPH.RIGHT
run = footer.add_run('FileHub Kullanım Kılavuzu   '); run.font.size = Pt(9)
field = OxmlElement('w:fldSimple'); field.set(qn('w:instr'),'PAGE')
footer._p.append(field)
for paragraph in doc.paragraphs:
    for run in paragraph.runs:
        run.font.name = 'Arial'
        run._element.get_or_add_rPr().get_or_add_rFonts().set(qn('w:hAnsi'), 'Arial')
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
doc.save(OUTPUT)
print(OUTPUT)
