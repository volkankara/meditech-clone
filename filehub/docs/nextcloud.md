# Nextcloud Entegrasyonu

## Sürüm ve uygulamalar

Üretimde Nextcloud 34 kararlı serisi ve uyumlu Group Folders sürümü sabitlenir. `files_versions`, `files_trashbin`, `files_sharing`, `activity`, `admin_audit` ve `groupfolders` uygulamaları etkin olmalıdır. Ana sürüm yükseltmesi önce staging ortamında WebDAV/OCS sözleşme testlerinden geçer.

## Kullanılan yüzeyler

| İşlem | Nextcloud yüzeyi |
|---|---|
| Dosya listeleme / metadata | `PROPFIND /remote.php/dav/groupfolders/{userId}` |
| Klasör oluşturma | `MKCOL` |
| İsim değiştirme | `MOVE` |
| Silme | `DELETE` (trashbin etkin) |
| Büyük upload | `/remote.php/dav/uploads/{userId}/{uploadId}` |
| Finalize | `.file` kaynağını `MOVE` |
| External link | OCS Share API, `shareType=3` |
| Ortak alan | Group Folders REST API |
| Kullanıcı provision | OCS Provisioning API |

Tüm OCS çağrıları `OCS-APIRequest: true` ve `format=json` kullanır. Backend 401/403/404/507 durumlarını kullanıcı dostu domain hatalarına çevirir.

## Yetki eşlemesi

Portal izinleri Nextcloud bitleriyle birebir aynı değildir. Portal her çağrıda kendi açık iznini denetler, ardından Nextcloud için en dar kapsayıcı hakları uygular.

| Portal | Davranış |
|---|---|
| VIEW | listeleme ve güvenli preview |
| DOWNLOAD | ham dosya indirme |
| UPLOAD | create |
| EDIT | update / rename / overwrite onayı sonrası yeni sürüm |
| DELETE | trashbin'e taşıyan delete |
| MANAGE | üyeler, roller, linkler ve ayarlar |

Nextcloud share bitleri `read=1`, `update=2`, `create=4`, `delete=8`, `share=16` olarak çevrilir. DOWNLOAD portal tarafında ayrıca denetlenir; public linkte Nextcloud 30+ `permissions/download` share attribute'u kullanılır.

## Service account

`fileportal-service` normal kullanıcı değildir ve arayüzde listelenmez. Kimlik bilgisi yalnız backend env dosyasında bulunur. Günlük dosya işlemlerinde admin hesabı kullanılmaz. Group Folder oluşturma gibi yönetim çağrıları için ayrı dar yetkili yönetim app-password'ı gerekirse ikinci secret olarak tanımlanır.

## Sağlık kontrolü

API başlangıçta Nextcloud'a bağlanmayı zorunlu kılmaz; `/healthz` process ve DB durumunu, `/readyz` DB + Nextcloud erişimini denetler. Bu sayede geçici Nextcloud kesintisinde process restart döngüsüne girmez, ancak Nginx/monitoring trafiği hazır olmayan instance'a yönlendirmez.

