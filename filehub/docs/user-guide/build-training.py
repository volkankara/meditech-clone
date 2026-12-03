#!/usr/bin/env python3
"""Create an expanded training manual from the retained FileHub DOCX styles.
Run with the Codex bundled Python. Render and inspect all pages before delivery.
"""
from pathlib import Path
import hashlib
import json
import re
from zipfile import ZipFile
from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
from PIL import Image
from training_screens import SCREENS
from training_forms import FORMS

ROOT = Path(__file__).resolve().parents[2]
REF = ROOT / 'artifacts/documents/FileHub-Tum-Sistem-Kullanim-Kilavuzu.docx'
OUT = ROOT / 'artifacts/documents/FileHub-Egitim-ve-Kullanim-Dokumani.docx'
ASSETS = ROOT / 'docs/user-guide/assets/training'
EXPECTED = 'fc5a0079d541c1319e5402cfc3d909d3a936aa85245aa6131a068c24c872ffca'
assert hashlib.sha256(REF.read_bytes()).hexdigest() == EXPECTED, 'Retained reference changed'
with ZipFile(REF) as z:
    baseline = {n: hashlib.sha256(z.read(n)).hexdigest() for n in z.namelist()}
doc = Document(REF)
for el in list(doc.element.body):
    if el.tag != qn('w:sectPr'): doc.element.body.remove(el)
doc.core_properties.title = 'FileHub Eğitim ve Kullanım Dokümanı'
doc.core_properties.subject = 'Ekranlar formlar işlemler ve örnek senaryolar'
doc.core_properties.author = 'FileHub'
doc.core_properties.comments = ''
for run in doc.sections[0].footer.paragraphs[0].runs:
    if 'Kullanım Kılavuzu' in run.text: run.text = 'FileHub Eğitim ve Kullanım   '
settings = doc.settings.element
update = settings.find(qn('w:updateFields'))
if update is None: update = OxmlElement('w:updateFields'); settings.append(update)
update.set(qn('w:val'), 'true')
counter = 2000
index = []
figures = []
def anchor(par, key):
    global counter
    counter += 1
    a,b=OxmlElement('w:bookmarkStart'),OxmlElement('w:bookmarkEnd')
    a.set(qn('w:id'),str(counter));a.set(qn('w:name'),key);b.set(qn('w:id'),str(counter))
    par._p.insert(0,a);par._p.append(b)
def p(text='', boldlead=None):
    par=doc.add_paragraph();par.paragraph_format.widow_control=True
    if boldlead: par.add_run(boldlead+' ').bold=True
    par.add_run(text);return par
def heading(text,level=2,key=None,new=False):
    par=doc.add_heading(text,level)
    if new: par.paragraph_format.page_break_before=True
    if key: anchor(par,key);index.append((level,text,key))
    return par
def link(par,text,key):
    h=OxmlElement('w:hyperlink');h.set(qn('w:anchor'),key)
    r=OxmlElement('w:r');pr=OxmlElement('w:rPr');c=OxmlElement('w:color');c.set(qn('w:val'),'184B78');pr.append(c);r.append(pr)
    t=OxmlElement('w:t');t.text=text;r.append(t);h.append(r);par._p.append(h)
def steps(items,keep_last=False):
    for i,text in enumerate(items,1):
        par=p();par.paragraph_format.left_indent=Inches(.2);par.paragraph_format.first_line_indent=Inches(-.2)
        par.add_run(f'{i}. ').bold=True;par.add_run(text)
        if keep_last and i==len(items): par.paragraph_format.keep_with_next=True
def table(headers,rows,widths=None):
    widths=widths or [1.65,5.25]
    t=doc.add_table(rows=1,cols=len(headers));t.autofit=False
    for c,w in zip(t.columns,widths):c.width=Inches(w)
    for c,v in zip(t.rows[0].cells,headers):c.text=v
    for row in rows:
        for c,v in zip(t.add_row().cells,row):c.text=str(v)
    for ri,row in enumerate(t.rows):
        pr=row._tr.get_or_add_trPr();repeat=OxmlElement('w:tblHeader' if ri==0 else 'w:cantSplit');pr.append(repeat)
        for ci,cell in enumerate(row.cells):
            cell.width=Inches(widths[ci]);cell.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
            pr=cell._tc.get_or_add_tcPr();border=OxmlElement('w:tcBorders')
            for edge in ('top','left','bottom','right'):
                b=OxmlElement('w:'+edge)
                for k,v in [('val','single'),('sz','6'),('color','D9D9D9')]:b.set(qn('w:'+k),v)
                border.append(b)
            pr.append(border);mar=OxmlElement('w:tcMar')
            for edge in ('top','left','bottom','right'):
                m=OxmlElement('w:'+edge);m.set(qn('w:w'),'100');m.set(qn('w:type'),'dxa');mar.append(m)
            pr.append(mar);shade=OxmlElement('w:shd');shade.set(qn('w:fill'),'173B5D' if ri==0 else ('F3F6F8' if ri%2==0 else 'FFFFFF'));pr.append(shade)
            for par in cell.paragraphs:
                par.paragraph_format.space_after=Pt(2);par.paragraph_format.line_spacing=1.05
                for r in par.runs:r.font.size=Pt(10);r.bold=ri==0;r.font.color.rgb=RGBColor(255,255,255) if ri==0 else RGBColor(0,0,0)
    p();return t
def picture(name,caption,legend=''):
    img=ASSETS/(name+'.png')
    if not img.exists(): raise RuntimeError(f'Missing verified screenshot {img}')
    par=p();par.alignment=WD_ALIGN_PARAGRAPH.CENTER;par.paragraph_format.keep_with_next=True
    with Image.open(img) as pixels: iw,ih=pixels.size
    run=par.add_run();run.add_picture(str(img),width=Inches(min(6.85,5.1*iw/ih)))
    for el in par._p.iter(qn('wp:docPr')):el.set('descr',caption+(' '+legend if legend else ''))
    p(caption,boldlead=f'{"Şema" if "akis-" in name else "Ekran"} {len(figures)+1}')
    if legend:p(legend)
    figures.append(name)
    if name in {'10-belge-yukle','13-belge-bilgileri','20-tur-yonetimi','21-kod-yonetimi'}:
        p('Görsel, uzun formun ekranda görünen bölümünü gösterir. Alt alanlara ilerlemek için pencere içinde kaydırın; bütün alanların açıklamaları 5. bölümde yer alır.')
def section(n,title):
    heading(f'{n} {title}',1,f'Section{n}',True)
def go(text,key):
    # Keep navigation with the final explanatory paragraph, not alone on a page.
    doc.paragraphs[-1].paragraph_format.keep_with_next=True
    link(p(),text,key)

title=p('FileHub Eğitim ve Kullanım Dokümanı');title.style=doc.styles['Title'];anchor(title,'Top')
p('Çalışanlar alan sahipleri ve sistem yöneticileri için')
p('Ekranlar form alanları ve günlük işlemler')
p('6 Ekim 2026')
heading('Bu dokümanın amacı')
p('FileHub içinde bir işi nereden başlatacağınızı, hangi bilgileri gireceğinizi ve işlemin tamamlandığını nasıl anlayacağınızı bu dokümanda bulabilirsiniz. İlk kez kullanan çalışanlar için giriş ve günlük kullanım adımları; alan sahipleri ve sistem yöneticileri için yönetim işlemleri ayrı anlatılır. Belge Merkezi ve Belge Kabul ekranları, ortak alanlarla birlikte açıklanır.')
p('Önce yapmak istediğiniz işi içindekilerden bulun. Ekrandaki numaralı işaretleri ilgili açıklamayla eşleştirin. Ardından işlem adımlarını sırayla uygulayın ve beklenen sonucu kontrol edin. Gerekli yetkiniz yoksa aynı işlemi başka yoldan denemek yerine alan sahibinden veya sistem yöneticisinden yardım isteyin.')
p('İnsan Kaynakları ve demiryolu Teknik Ofis örnekleri günlük işleri kolaylaştırmak içindir. Eğitimdeki hat kesimi, kilometre, kişi adı, kod ve süreleri kendi kaydınıza aynen kopyalamayın. Belge türleri, roller, kodlar ve saklama süreleri kurumunuzun tanımlarına göre değişebilir.')
p('Bu sürümde fiziksel belge imhası yapılmaz. AI sözleşme incelemesi ve Gmail belge kabulü canlı ortamda kapalıdır. OCR, yani taranmış sayfadaki yazıyı metne çevirme işlemi, sunucuda yürütülür. Ekranda bulunabilen bir sekme, bağlı servisin mutlaka açık olduğu anlamına gelmez.',boldlead='Önemli')
doc.add_page_break(); toc=heading('İçindekiler',1,key='Contents')
p('Ana bölümlerden veya ekran dizininden bir başlığa tıklayarak ilgili açıklamaya geçebilirsiniz. PDF görüntüleyicinizin yer imleri paneli de başlıkları gösterir.')
toc_insert_after=p()

section(1,'Amaç kapsam ve temel kavramlar')
heading('Dosya ile belge kaydını ayırma')
p('Dosya, bilgisayarınızdaki PDF, Word belgesi, metin veya görseldir. Belge kaydı ise bu dosyanın başlığını, türünü, numarasını, gizliliğini, sürümlerini ve iş akışı geçmişini birlikte tutar. Ortak alan, içeriğin saklandığı çalışma alanıdır. Belge Merkezi, farklı alanlardaki erişebildiğiniz belge kayıtlarını tek listede toplar. Belge Kabul, gelen dosyaların kontrol edilip doğru hedefe yerleştirildiği ara aşamadır.')
p('Örneğin “Hat-A-olcum.pdf” bilgisayarınızda hazırladığınız dosyadır. FileHub içinde “Hat kesimi A saha ölçüm raporu” başlığıyla, TO-2026-001 numarasıyla ve bir onay geçmişiyle yönetilebilir. Dosyada düzeltme olduğunda aynı kayda yeni sürüm ekleyebilirsiniz. Böylece eski dosya ve hangi kararın hangi sürümde verildiği kaybolmaz.')
table(['İhtiyacınız','Kullanacağınız yol'],[('Sıradan dosya saklama','Ortak Alanlar içindeki Dosyalar sekmesi. Bu yükleme kendiliğinden onay akışlı belge kaydı oluşturmaz.'),('Numarası ve geçmişi olan belge','Belge Merkezi içindeki Belge Yükle veya alanın Belgeler sekmesi.'),('Gelen belgenin türü ya da hedefi belirsiz','Belge Kabul içindeki yükleme ve yönlendirme işlemleri.'),('Dosyaları paket halinde alma','Alan Ayarları içinden ZIP işi başlatma, Arşivler içinden izleme.'),('Tam sistem geri dönüşü','Operasyon ekibinin sağlayıcı yedek süreci. Kullanıcı menüsündeki ZIP bu işlem değildir.')])
heading('İçeriği kim oluşturur')
p('Normal akışta dosyanın içeriğini siz Word, Excel veya başka bir programda hazırlarsınız; ya da size gelen dosyayı kaydedersiniz. Kağıt evrakı tarayıp PDF veya desteklenen görsel haline getirebilirsiniz. FileHub, bu sürümde boş bir Word sayfası açıp bütün belgeyi sizin yerinize yazan bir editör değildir. “Belge Yükle” bir dosyayı kayda alır; “Belge bilgileri” ise dosyanın dışındaki tanımlayıcı bilgileri düzenler.')
heading('Kılavuzdaki anlatımı okuma')
p('Zorunlu, boş bırakılamayan alan demektir. İsteğe bağlı alanı yalnız anlamlı bilgi varsa doldurun. Koşullu alan ise başka bir seçime bağlı olarak görünür veya gerekli hale gelir. Örneğin bazı türlerde “Ölçüm tarihi” zorunlu olabilir; manuel numara yazıldığında “Manuel numara gerekçesi” açılabilir. Bu iki durum bütün belgelerde aynı değildir.')
p('Beklenen sonuç, işlemin başarılı olduğunu anlayacağınız işarettir. Hata veya dikkat paragrafı, yanlış sonuca götürebilecek durumları açıklar. Kaydetmeden kapatmak genellikle formdaki henüz kaydedilmemiş değişikliği bırakır. Buna karşılık tamamlanmış bir yükleme ya da verilmiş karar, pencereyi kapattığınız için geri alınmaz.')

section(2,'Giriş genel arayüz ve gezinme')
heading('Giriş ekranını kullanma')
picture('01-giris','Kullanıcı hesabıyla giriş ekranı','1 kullanıcı adınız veya e-posta adresiniz; 2 parolanız; 3 giriş işlemini başlatan düğme.')
steps(['Kurumun FileHub adresini açın: https://filehub.burayrailway.com/. Adreste yazım hatası olmadığını kontrol edin. Eğitim ortamında size verilen yerel adres kullanılır.','E-posta veya Kullanıcı Adı alanına kendi hesabınızı yazın. Şifre alanına size ait parolayı girin. Göz simgesi yazıyı gösterir veya gizler; ortak bilgisayarda açık bırakmayın.','Beni hatırla seçeneğini yalnız size ait, güvenli cihazda değerlendirin. Giriş Yap düğmesine bir kez basın.','Ana ekran açıldığında sağ üstteki adın size ait olduğunu kontrol edin. Farklı bir hesap açıksa sol alttaki profil ve çıkış düğmesinden çıkın.'])
p('Ana ekran ve erişebildiğiniz alanlar açılır. Hiç alan görmüyorsanız giriş başarılı olsa da henüz üyelik veya belge yetkisi verilmemiş olabilir.',boldlead='Beklenen sonuç')
heading('ERP üzerinden giriş')
steps(['ERP sistemine kendi hesabınızla giriş yapın.','ERP içinde kurumun FileHub kısayolunu açın. Kısayol sizi FileHub oturumuna geçirir.','FileHub üst çubuğunda doğru kullanıcı adını kontrol edin. ERP hesabı olmak otomatik olarak bütün alanları görmek anlamına gelmez.','Geçiş bağlantısı eskimiş veya kullanılmış ise aynı bağlantıyı kopyalayıp tekrar denemeyin; ERP kısayolundan yeni giriş başlatın.'])
p('ERP tarafından yönetilen parolayı ERP üzerinden değiştirin. FileHub içinde yerel parola sıfırlama yolu ERP hesabına uygulanmaz. Hata devam ederse saat, kullanılan kısayol ve ekrandaki hata mesajını destek ekibine iletin; giriş bağlantısının tamamını veya parolanızı göndermeyin.')
heading('İlk giriş ve unutulan parola')
steps(['“Geçici parolanızı değiştirin” ekranı açılırsa Geçici parola alanına verilen parolayı yazın.','Yeni parola ve Yeni parola tekrar alanlarını aynı yeni parola ile doldurun. Yeni parola en az 12 karakter olmalı; büyük harf, küçük harf, rakam ve özel karakter içermelidir.','Parolayı Değiştir ve Devam Et düğmesini kullanın. Başka hesapla giriş yap seçeneği bu işlemi bitirmeden çıkış içindir.','Yerel hesabın parolası unutulduysa yöneticiden süreli, tek kullanımlık kod alın. Girişte Sıfırlama kodum var bağlantısını açın; kodu, yeni parolayı ve tekrarını girin. Süresi geçmiş veya kullanılmış kod için yeni kod isteyin.'])
heading('Ana ekranı tanıma')
picture('02-genel-bakis','Genel Bakış ve ortak gezinme araçları','1 ana menü; 2 bulunduğunuz ekrandaki arama; 3 belge bildirimleri; 4 erişebildiğiniz ortak alan kartı.')
table(['Araç','Ne yapar ve nasıl kullanılır'],[('Sol menü','Genel Bakış, Ortak Alanlar, Belge Merkezi, Belge Kabul, Aktivite ve Arşivler arasında geçer. Yönetim bölümü yalnız sistem yöneticisine görünür.'),('Üst arama','Arama kapsamı açık ekrana göre değişir. Belge Merkezi içerik arar; dosya ekranı açık klasörde ad arar. Menüler arasında tek bir küresel arama sonucu listesi değildir.'),('Büyüteç ve klavye kısayolu','Arama kutusunu kullanın. Ekranda gösterilen kısayol kutuya odaklanmayı kolaylaştırır; işletim sistemi klavyesine göre değişebilir.'),('Soru işareti','Yardım penceresini açar. Kısa hatırlatma içerir; ayrıntılı işlem için bu dokümanı kullanın.'),('Zil','Bildirim merkezini açar. Küçük işaret okunmamış bildirim olduğunu gösterir.'),('Sağ üst kullanıcı','Ayarlar ekranını açar. Ad ve kota gibi hesap bilgileri burada görülür.'),('Sol alt profil ve çıkış','Oturumu kapatır. Bu düğme ile sağ üstteki ayarlara giden kullanıcı düğmesi aynı işlev değildir.'),('Üç çizgili menü','Dar ekranda sol menüyü açar. Menüyü kapat simgesi içerik alanına dönmenizi sağlar.')])
heading('Pencereler sekmeler ve yaygın simgeler')
table(['Görünüm','Anlamı'],[('X veya Pencereyi kapat','Açık pencereyi kapatır; henüz gönderilmemiş bilgileri kaydetmez. Kayıt sürerken kapatma engellenebilir.'),('Vazgeç','Açık formdaki işlemi uygulamadan bırakır. Tamamlanmış kayıtları geri almaz.'),('Artı','Yeni alan, kullanıcı, sürüm veya satır oluşturmayı başlatır. Hangi nesne olduğu düğmenin yazısından anlaşılır.'),('Aşağı ok ve çizgi','İndirme işlemidir. Görüntüleme ile bilgisayarınıza kopya alma farklı izinler gerektirebilir.'),('Kalem','Normal dosyanın adını değiştirme gibi düzenleme işlemlerini açar.'),('Çöp kutusu','Normal dosyayı çöp kutusuna taşır veya bağlamına göre taslağı listeden kaldırır. Önce onay metnini okuyun.'),('Dönen simge','Yükleniyor veya işlem sürüyor. Tekrar tekrar tıklamayın.'),('Önceki ve Sonraki','Liste sayfasını veya PDF sayfasını değiştirir. Son sayfada Sonraki, ilk sayfada Önceki pasif olabilir.'),('Açılır başlık ve küçük ok','Gelişmiş filtre, çıkarılan metin veya sürüm doğrulama gibi ayrıntıları açıp kapatır.')])
p('Sekmeye tıklayınca ilgili panel açılır. Belge detayında klavye ile gezinirken ok tuşlarıyla sekmeleri seçip Enter veya boşlukla açabilirsiniz. Tab tuşuyla alanlar arasında ilerleyin. Bir hata alanına odak taşındığında önce o alanı düzeltin; tüm formu yeniden doldurmanız gerekmeyebilir.')

section(3,'Kullanıcı rolleri ve erişim kuralları')
heading('Alan rolü ile belge rolü arasındaki fark')
p('Alan rolü, ortak alandaki sıradan dosyaları nasıl kullanacağınızı belirler. Belge rolü, birim ve belge kapsamındaki işlemleri yönetir. Sistem yöneticisi ise hesap ve politika yönetimi yapar; bu unvan tek başına bütün özel alanların veya gizli belgelerin içeriğini okuma hakkı vermez. Erişim kararı yalnız rol adına bakılarak verilmez.')
table(['Alan rolü','Normal dosya üzerinde temel kullanım'],[('Görüntüleyici','Görüntüler ve indirir; yükleme veya düzenleme yapmaz.'),('Katkıcı','Görüntüleme ve indirmeye ek olarak yükler.'),('Editör','İçerik düzenleme ve silme yetkileri vardır.'),('Onaylayan','Görüntüleme, indirme ve belge onayına uygun içerik yetkileri vardır; belge durumu ve görev ayrılığı ayrıca uygulanır.'),('İçerik yöneticisi','Paylaşım ve belge onayı dahil geniş içerik yetkileri vardır; üyeleri ve alan ayarlarını yönetme hakkı yoktur.'),('Alan sahibi','Üyeler, ayarlar ve sahiplik işlemlerinin yetkilisidir. Belgeye ilişkin kurum kuralları ve açık retler yine dikkate alınır.')])
heading('Belgeye erişirken birlikte denetlenen koşullar')
steps(['Kullanıcı aktif ve oturum geçerli mi?','Alan üyeliği, birim rolü veya belgeye özel izin gibi geçerli bir görüntüleme hakkı var mı?','İzin kapsamı bu belgeyi içeriyor mu? Örneğin yalnız kendi belgeleri kapsamı bütün birimi kapsamaz.','Gizlilik yetkisi belge seviyesini karşılıyor mu? Gizli ve Çok gizli için ayrıca gizli belge görüntüleme izni gerekir.','İstenen işlem için ayrı izin var mı? Görüntüleme, indirme, düzenleme ve onay farklı işlemlerdir.','Belgenin durumu, iş akışı adımı, saklama kilidi ve açık ret kuralı işlemi engelliyor mu?'])
p('Geçerli bir Reddet istisnası başka bir İzin ver kaydıyla otomatik aşılmaz. Bir görev size atanmış olsa bile belgenin görüntüleme yetkisinin ayrıca doğru olması gerekir. Aynı şekilde indirme izni, onay verme yetkisi değildir.',boldlead='Dikkat')
heading('Ortak alan erişimi olmadan kabul belgesini görme')
picture('39-belgeye-ozel-kabul','Belgeye özel izinle sınırlı Belge Kabul görünümü','1 erişimin yalnız yetkili kayıtlarla sınırlı olduğu açıklama; 2 açılabilen ilgili belgenin başlığı.')
p('Elif kabul alanının normal dosyalarına üye değildir. Ancak kendisine gelen saha notu için belge görüntüleme izni verilmiştir. Belge Kabul içinde yalnız o kayıt görünür. Elif başlığa tıklayıp kendisine tanınan belge işlemlerini kullanabilir; diğer dosyaları, yükleme araçlarını, yönlendirme kurallarını ve Gmail yönetimini göremez. Sorunu çözmek için bütün kabul alanını şirkete açmak gerekmez.')
p('Belgeye özel izni kaldırmak yalnız o izni kaldırır. Kullanıcının başka bir birim rolü veya alan üyeliği varsa erişimi oradan sürebilir. Tam erişim kaldırma gerektiğinde bütün geçerli yetki yolları birlikte gözden geçirilmelidir.')
heading('Gizlilik seviyesini doğru seçme')
table(['Seviye','Günlük karar örneği'],[('Genel','Kurumun geniş kullanım için uygun gördüğü içerik. Bu etiket tek başına internet bağlantısı oluşturmaz.'),('Birim içi','Normal kurum içi belge. Şirket içi alanda bu etiket tek başına departman sınırı oluşturmaz.'),('Kısıtlı','Belirli ekip veya kişilerle sınırlanacak kayıt. Alan görünürlüğünü ve uygun belge yetkisini birlikte düzenleyin.'),('Gizli','Hassas personel veya kurum bilgisi için yüksek yetki gerektiren kayıt. Özel alan ve kontrollü izin tercih edin.'),('Çok gizli','En yüksek erişim kontrolü gerektiren kurum içeriği. Yalnız kurumun yetkilendirdiği kişilere verilmelidir.')])
p('Belge onaylandığında erişim listesi kendiliğinden genişlemez. Şirket içi alan ise sıradan dosyalar için bütün aktif şirket kullanıcılarına görüntüleme ve indirme açabilir. Bir taslağın onaylanmamış olması onu kendiliğinden görünmez yapmaz. İK kişisel evrakını özel alanda ve uygun gizlilikte tutun.')

section(4,'Modüllere göre ekran eğitimi')
p('Bu bölüm ekranları kullanım sırasıyla açıklar. Bir ekranın amacı, açılma yolu, görünür araçları, işlemin adımları ve sonucunu birlikte okuyun. Form alanlarının sınırları ve örnekleri 5. bölümde topluca bulunur. Yönetici bölümleri çalışan hesabında görünmeyebilir; buna karşılık bir belgeye erişim verilmiş kullanıcı Belge Merkezi içinden yalnız ilgili kayıtları kullanabilir.')
for i,s in enumerate(SCREENS,1):
    heading(f'4 {i} {s["title"]}',2,f'Screen{i}',True)
    p(s['purpose']);p(s['path'],boldlead='Nereden açılır');p(s['role'],boldlead='Kim kullanabilir')
    if s.get('image'):picture(s['image'],s.get('caption',s['title']),s.get('legend',''))
    heading('Ekrandaki araçlar',3);table(['Araç veya bölüm','Kullanım ve etkisi'],s['controls'])
    heading('İşlemi adım adım yapma',3);steps(s['steps'])
    p(s['result'],boldlead='Beklenen sonuç');p(s['pitfall'],boldlead='Dikkat ve sorun çözme')
    if s.get('example'):p(s['example'],boldlead='Basit örnek')
    go('Form alanlarını ayrıntılı incele','Section5')

section(5,'Formlar ve alan açıklamaları')
p('Aşağıdaki tablolar, formda ne yazacağınızı ve hangi seçimin başka bir alanı etkilediğini açıklar. Zorunlu alanlar boş bırakılırsa kayıt yapılmaz. Varsayılanı olan bir alanı değiştirmeden de kullanabilirsiniz; ancak özellikle gizlilik ve hedef alanı gözden geçirin. Takvim alanları tarayıcınızın yerel gösterimini kullanabilir; geçerli gün ay ve yıl seçin. Aynı isimde farklı bölümde görünen alanlar farklı nesneleri değiştirebilir.')
for i,f in enumerate(FORMS,1):
    heading(f'5 {i} {f["title"]}',2,f'Form{i}',True)
    form_pictures={4:('06-uye-ekle','Alan üyesi seçimi ve rol'),7:('11-dinamik-alanlar','Teknik rapor türünün zorunlu ek alanları')}
    if i in form_pictures:picture(*form_pictures[i])
    p(f['intro'])
    if i==15:
        p(f['dependency'],boldlead='Seçimler arasındaki ilişki')
        p(f['save'],boldlead='Kaydetme ve kontrol')
        table(['Alan','Gerekli mi','Anlamı geçerli giriş ve örnek'],f['fields'],[1.6,.85,4.45])
        trailing=doc.paragraphs[-1]._p
        trailing.getparent().remove(trailing)
        continue
    table(['Alan','Gerekli mi','Anlamı geçerli giriş ve örnek'],f['fields'],[1.6,.85,4.45])
    dependency=p(f['dependency'],boldlead='Seçimler arasındaki ilişki')
    dependency.paragraph_format.keep_with_next=True
    p(f['save'],boldlead='Kaydetme ve kontrol')

# Remaining training chapters are kept separate for readable, maintainable content.
from training_reference import render_reference
render_reference(section,heading,p,steps,table,picture,go)

# Source-derived static internal navigation. New expanded content is expected to
# repaginate; no unrefreshed numeric TOC claims are emitted.
cursor=toc_insert_after._p
for level,text,key in index:
    if key=='Contents':continue
    if level>2:continue
    par=doc.add_paragraph();par.paragraph_format.space_after=Pt(5)
    if level==2:par.paragraph_format.left_indent=Inches(.18)
    link(par,text,key);cursor.addnext(par._p);cursor=par._p
OUT.parent.mkdir(parents=True,exist_ok=True)
doc.save(OUT)
with ZipFile(OUT) as z:
    preserve=['word/styles.xml','word/numbering.xml','word/theme/theme1.xml','word/fontTable.xml']
    for name in preserve:
        if name in baseline:assert hashlib.sha256(z.read(name)).hexdigest()==baseline[name],f'Template part changed: {name}'
    targets={x.get(qn('w:anchor')) for x in doc.element.iter(qn('w:hyperlink')) if x.get(qn('w:anchor'))}
    bookmarks={x.get(qn('w:name')) for x in doc.element.iter(qn('w:bookmarkStart'))}
    assert targets<=bookmarks,'Broken navigation links'
assert hashlib.sha256(REF.read_bytes()).hexdigest()==EXPECTED
stats={'title':doc.core_properties.title,'referenceSha256':EXPECTED,'outputSha256':hashlib.sha256(OUT.read_bytes()).hexdigest(),'screens':len(SCREENS),'forms':len(FORMS),'figures':len(figures),'words':len(re.findall(r'\S+',' '.join(x.text for x in doc.paragraphs)+' '+' '.join(c.text for t in doc.tables for r in t.rows for c in r.cells))),'preservedParts':preserve,'internalLinkTargets':len(targets),'sourceApplicationRevision':'3c1ffeb','physicalDestructionEnabled':False,'productionAIEnabled':False,'productionGmailEnabled':False}
(ROOT/'.local/qa/training-reference-package.json').write_text(json.dumps(baseline,indent=2)+'\n')
(ROOT/'.local/qa/training-build.json').write_text(json.dumps(stats,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(stats,ensure_ascii=False,indent=2))
