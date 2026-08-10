# Arşiv ve Veri Koruma

Portalın “Arşiv oluştur” özelliği aynı VDS üzerinde disaster-recovery backup sağlamaz. UI bu işi backup olarak adlandırmaz ve veri güvencesi vaadinde bulunmaz.

Arşiv worker'ı ortak alan içeriğini Nextcloud WebDAV'dan güvenli geçici dizine okuyup gerçek ZIP üretir. İş PostgreSQL kuyruğunda çalışır; owner-only yetki, sistem politikası, tek aktif iş, kaynak/çıktı boyutu ve geçici disk temizliği uygulanır. Paket servis kullanıcısının özel `Buray-File-Hub-Arsivleri` klasörüne yüklenir, 7 gün indirilebilir ve sonra worker tarafından silinir. Talep, işleme, başarı, hata, indirme, iptal ve süre dolumu audit'e yazılır.

Gerçek veri koruma sunucu dışı şifreli object storage ile PostgreSQL, Nextcloud veritabanı, config/apps ve data volume'larının tutarlı yedeğini gerektirir. Ayrıntılı yedek/restore adımları [yerel operasyon runbook'unda](local-operations-runbook.md), denetim izi saklama kuralları [audit politikasında](audit-log-policy.md) tanımlıdır.
