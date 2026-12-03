# Denetim İzi Saklama ve Erişim Politikası

## Kapsam ve sahiplik

`ActivityLog`, kullanıcı, güvenlik, ortak alan, dosya, yükleme, paylaşım, arşiv ve sistem ayarı işlemlerinin merkezi denetim izidir. Kayıtların operasyonel sahibi Bilgi İşlem; erişim onay sahibi Bilgi Güvenliği/şirket yönetimidir. Ortak alan kullanıcıları yalnız erişebildikleri alanın kayıtlarını, `SYSTEM_ADMIN` ise merkezi yönetim görünümünü okuyabilir. Sistem yöneticiliği tek başına özel alan içeriğine erişim vermez.

Mevcut canlı sistemde `fyodor.dostoyevski` ve `bugra.korucu` kullanıcı adları için özel politika vardır. Hesap sahibi 6 Ekim 2026 tarihinde bu politikanın korunmasını istedi. Bu hesaplar etkin, silinmemiş ve `SYSTEM_ADMIN` rolünde olduklarında mevcut FileHub ortak alanlarında sahip düzeyinde erişim kullanır; gerçek alan sahibinin kimliği değiştirilmez. İki kullanıcı adına bağlı işlemler rol ve durumdan bağımsız olarak `ActivityLog` yazımı ve okumalarından muaftır. Diğer kullanıcılar ve aktörü olmayan sistem kayıtları normal audit kurallarına tabidir. Bu istisna geçmiş kayıtları silme yetkisi veya bütün sistemin eksiksiz aktör audit'i tuttuğu anlamına gelmez.

Belgeye özgü açık erişim reddi, gizlilik, hukuki saklama, karantina ve farklı kişilerin onay verme kuralları bu core istisnasıyla devre dışı bırakılmaz. Belge sürümleri, kararlar ve saklama kanıtları kullanıcı işlem logundan ayrı alan kayıtlarıdır; audit muafiyeti bunları silmez veya üretimlerini durdurmaz. Hata sonrası dosya kurtarma için eklenen teknik commit makbuzu aktör kimliği içermez ve kullanıcı işlem logu yerine kullanılmaz.

## Değiştirilemezlik

- Uygulamada `ActivityLog` güncelleme veya silme endpoint'i yoktur.
- PostgreSQL `prevent_activity_log_mutation` trigger'ı `UPDATE` ve `DELETE` işlemlerini veritabanı katmanında reddeder.
- Kayıt oluşturma; UTC zaman, aktör, alan, nesne, eylem, sonuç, IP, istek kimliği ve yalnız güvenli metadata içerir.
- Parola, reset tokenı, cookie, Authorization değeri, CSRF tokenı, paylaşım tokenı ve dosya içeriği metadata'ya yazılamaz.
- Düzeltme gereken bir olay silinmez; yeni bir düzeltme olayı eklenir.

## Saklama

- Çevrimiçi ve aranabilir minimum saklama süresi 365 gündür.
- Güvenlik olayı veya hukuki saklama kararı bulunan kayıtlar süre sonunda otomatik silinmez.
- Bu sürüm otomatik purge çalıştırmaz. Saklama süresi dolan kayıtların kaldırılması ancak onaylı değişiklik kaydı, olay/hukuki saklama kontrolü, doğrulanmış şifreli yedek ve geçici trigger bakım penceresiyle DBA tarafından yapılabilir.
- Yedekler üretim sistemi dışında, erişim kontrollü ve şifreli tutulur. Günlük artımlı/lojik yedek, haftalık tam yedek ve en az 30 günlük çevrim önerilir; denetim kayıtları için yıllık saklama hedefi korunur.
- Sunucu ve PostgreSQL saatleri NTP ile UTC'ye senkronize edilir; kullanıcı arayüzü zamanı `Europe/Istanbul` yerel biçiminde gösterir.

## Dışa aktarma ve inceleme

- CSV dışa aktarma yalnız `SYSTEM_ADMIN` için, hız sınırlı endpoint üzerinden yapılır ve `AUDIT_EXPORTED` olayı üretir.
- CSV hücrelerinde formül enjeksiyonuna yol açabilecek başlangıç karakterleri güvenli hale getirilir.
- Dışa aktarılan dosya yetkili kişi tarafından güvenli konumda tutulur; e-posta veya genel paylaşım bağlantısıyla dağıtılmaz.
- Haftalık inceleme: tekrarlanan giriş reddi, hız sınırı, yönetici rol değişimi, kullanıcı silme, parola sıfırlama, özel alan erişim reddi ve arşiv hataları.
- Aylık inceleme: son aktif yönetici sayısı, uzun süre açık oturumlar, başarısız provisioning, bekleyen upload/arşiv işleri ve saklama kapasitesi.

## Doğrulama

Her release adayı aşağıdakileri kanıtlar:

1. Normal kullanıcı merkezi audit endpoint'inde `403` alır.
2. Alan üyesi erişemediği alanın audit endpoint'inde `404` alır.
3. Cursor sayfalamasında kayıt atlanmaz ve tekrarlanmaz.
4. PostgreSQL üzerinden doğrudan `UPDATE`/`DELETE` denemesi trigger tarafından reddedilir.
5. CSV export olayı denetim izinde görünür ve hiçbir secret içermez.
