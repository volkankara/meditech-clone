"""Original code-native workflow diagrams, not edits of screenshot pixels."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
OUT=Path(__file__).resolve().parent/'assets/training'
BLUE='#173B5D'; PALE='#F3F6F8'; GRAY='#D9D9D9'
font='/System/Library/Fonts/Supplemental/Arial.ttf'
bold='/System/Library/Fonts/Supplemental/Arial Bold.ttf'
def diagram(name,title,nodes,foot):
    im=Image.new('RGB',(2100,1030),'white');d=ImageDraw.Draw(im)
    d.text((80,50),title,font=ImageFont.truetype(bold,52),fill=BLUE)
    positions=[(80,160),(770,160),(1460,160),(1460,530),(770,530),(80,530)]
    for i,(head,body) in enumerate(nodes):
        x,y=positions[i];d.rounded_rectangle((x,y,x+560,y+240),radius=12,fill=PALE,outline=GRAY,width=3)
        d.ellipse((x+22,y+22,x+79,y+79),fill=BLUE)
        d.text((x+42,y+30),str(i+1),font=ImageFont.truetype(bold,32),fill='white')
        d.text((x+100,y+29),head,font=ImageFont.truetype(bold,32),fill='black')
        for j,line in enumerate(body.split('\n')):d.text((x+25,y+112+j*45),line,font=ImageFont.truetype(font,30),fill='black')
    arrows=[((665,280),(744,280)),((1355,280),(1434,280)),((1740,430),(1740,504)),((1434,650),(1355,650)),((744,650),(665,650))]
    for a,b in arrows:
        d.line([a,b],fill=BLUE,width=7);x,y=b
        if a[0]<x:tri=[(x,y),(x-18,y-12),(x-18,y+12)]
        elif a[0]>x:tri=[(x,y),(x+18,y-12),(x+18,y+12)]
        else:tri=[(x,y),(x-12,y-18),(x+12,y-18)]
        d.polygon(tri,fill=BLUE)
    for j,line in enumerate(foot.split('\n')):d.text((80,855+j*49),line,font=ImageFont.truetype(font,33),fill=BLUE)
    OUT.mkdir(parents=True,exist_ok=True);im.save(OUT/(name+'.png'))
diagram('40-akis-belge','Dosyadan kontrollü belgeye',[
('Hazırla','Gerçek dosyayı oluştur\nve kontrol et.'),('Kayda al','Alan, tür ve bilgileri seç.\nTaslak ve sürüm oluşur.'),('Doğrula','İşleme sonucu ve asıl\ndosyayı karşılaştır.'),('İncele / kontrol et','Görüşü kaydet;\nuygun adıma havale et.'),('Nihai karar','Yetkili güncel sürümü\nonaylar veya geri gönderir.'),('Revizyon','Düzeltme için yeni sürüm;\ntekrar inceleme ve onay.')],
'İade veya ret: gerekçeyi oku, uygun düzeltmeyi aynı kayıt üzerinde yap.\nOnay erişimi genişletmez; yeni çalışma sürümü henüz onaylı olmayabilir.')
diagram('41-akis-kabul','Gelen belgeyi doğru ekibe ulaştırma',[
('Gelen dosya','Kabul sorumlusu\ndosyayı yükler.'),('İşleme','Güvenlik ve metin\nçıkarımı tamamlanır.'),('Tür kontrolü','Öneriyi asıl dosyayla\nkarşılaştır.'),('Gerekli uzman','Yalnız ilgili belgeye\nsınırlı erişim verilebilir.'),('Hedefe yönlendir','Yetkili türü ve\nhedefi doğrular.'),('Departman işi','Aynı kayıt hedefte\nnormal akışa alınır.')],
'Güvenli otomatik kural uygun kaydı ilerletebilir; belirsizlik manuel kontrol ister.\nKabul kaydını görmek, kabul alanının bütün dosyalarını görmek değildir.')
diagram('42-akis-erisim','Önce ihtiyacı belirle sonra erişim ver',[
('İhtiyaç','Bütün alan mı, birim işi mi,\nyalnız tek belge mi?'),('Doğru yol','Alan üyeliği, birim rolü\nveya belgeye özel izin.'),('İşlem seçimi','Görüntüleme ve indirme\nayrı haklardır.'),('Diğer koşullar','Gizlilik, kapsam, açık ret,\ndurum ve görev ayrılığı.'),('Kendi hesabıyla dene','Kişi yalnız gerekli\nkaydı açabilmeli.'),('İş bitince kontrol','Süreyi / izni sonlandır.\nDiğer izin yollarına bak.')],
'Görev ataması ve ilişki oluşturma tek başına görüntüleme hakkı vermez.\nTek belge ihtiyacını bütün kabul alanını şirkete açarak çözmeyin.')
diagram('43-akis-saklama','Saklama politikası ve korunan dosyalar',[
('Kurum kararı','Gerçek tür bazlı süre\nve kurallar onaylanır.'),('Politika sürümü','Başlangıç ve yaklaşım\ntanımlanır.'),('Belgeye bağlama','Uygun sürüm ve\ngerekçe kaydedilir.'),('Aday değerlendirme','Süre, kilit, aktif süreç\nve alan kontrol edilir.'),('Farklı kişi kararları','Talep sahibi dışında\nbağımsız onaylar gerekir.'),('Kanıt korunur','İnceleme ve karar kaydı\nsaklanır; dosya silinmez.')],
'Bu sürüm fiziksel imha yapmaz. Eğitim gün sayıları gerçek kurum politikası değildir.\nSaklama incelemesi, ZIP paketi ve tam sunucu yedeği farklı işlemlerdir.')
