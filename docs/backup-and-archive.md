# Arşiv ve Veri Koruma

Portalın “Arşiv oluştur” özelliği aynı VDS üzerinde disaster-recovery backup sağlamaz. UI bu işi backup olarak adlandırmaz ve veri güvencesi vaadinde bulunmaz.

Arşiv worker'ı ortak alan içeriğini Nextcloud WebDAV'dan güvenli geçici dizine okuyup gerçek ZIP üretir. İş PostgreSQL kuyruğunda çalışır; owner-only yetki, sistem politikası, tek aktif iş, kaynak/çıktı boyutu ve geçici disk temizliği uygulanır. Paket servis kullanıcısının özel `Buray-File-Hub-Arsivleri` klasörüne yüklenir, 7 gün indirilebilir ve sonra worker tarafından silinir. Talep, işleme, başarı, hata, indirme, iptal ve süre dolumu audit'e yazılır.

5 Ekim 2026 kullanıcı kararıyla mevcut ZIP arşiv altyapısı korunur ve sağlayıcının günlük **tam sunucu imajı** veri koruma için yeniden kullanılır; yeni bir yedekleme sistemi geliştirilmeyecektir. Depolama/kota tutarlılığı ve hata sonrası kurtarma geliştirmeleri ertelenmez. Günlük yedek, yükleme/taşıma sırasında oluşabilecek anlık dosya/veritabanı uyumsuzluğunu otomatik onaran journal'ın yerine geçmez.

Yayın kabulünde sağlayıcı yedeğinin PostgreSQL, Nextcloud veritabanı, config/apps ve data volume'larını kapsadığı; uygulama dışından erişilebilir, tutarlı ve geri yüklenebilir olduğu doğrulanmalıdır. Belge dosyalarının ZIP'te bulunması belge metadata'sı, dinamik alanlar, sürüm pointer'ları, workflow kararları veya yetki kayıtlarının da ZIP'e girdiği anlamına gelmez; bunlar PostgreSQL yedeğinde korunur. Günlük yedek daha yeni işlemler için sıfır veri kaybı garantisi değildir; gerçek snapshot zamanı, retention ve geri dönüş koşulları sağlayıcıyla teyit edilmelidir.

Ayrıntılı yedek/restore adımları [yerel operasyon runbook'unda](local-operations-runbook.md), denetim izi saklama kuralları [audit politikasında](audit-log-policy.md) tanımlıdır. Yerel ZIP testi sağlayıcının günlük yedeği veya sunucuda restore tatbikatı yapıldığına kanıt değildir.
