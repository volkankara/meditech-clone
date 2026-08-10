# Arşiv ve Veri Koruma

Portalın “Arşiv oluştur” özelliği aynı VDS üzerinde disaster-recovery backup sağlamaz. UI bu işi backup olarak adlandırmaz ve veri güvencesi vaadinde bulunmaz.

İlk provider ortak alan içeriğini Nextcloud WebDAV'dan okuyarak ZIP stream'i üretir ve kullanıcıya indirir. Büyük alanlarda işlem PostgreSQL job kuyruğunda çalışır, quota ve geçici disk limiti denetlenir. Kalıcı yerel arşiv varsayılan olarak kapalıdır.

Gerçek veri koruma daha sonra sunucu dışı şifreli object storage ve ayrıca PostgreSQL/Nextcloud config backup planı gerektirir. S3, Backblaze B2 veya Wasabi provider'ı eklenmesi bu ilk sürümün dışındadır.

