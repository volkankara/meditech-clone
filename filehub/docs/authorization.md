# Belge Yetkilendirme Sistemi (RBAC/ABAC)

Belge Merkezi'ndeki her istek, kullanıcının **rolü + organizasyon birimi + belgenin gizlilik seviyesi + belge durumu + iş akışındaki görev + belge sahipliği** birlikte değerlendirilerek yetkilendirilir. Karar her zaman backend'de verilir (`server/access/*`); arayüzde gizlenen düğme güvenlik mekanizması değildir. Varsayılan karar **ret**tir: açıkça verilmemiş izin yoktur.

## Bileşenler

| Katman | Dosya | Görev |
|---|---|---|
| Katalog | `server/access/catalog.ts` | İzin anahtarları (`document.create`, `document.approve`, …), kapsamlar, gizlilik seviyeleri, belge durumları, işlem→izin/durum tablosu, varsayılan roller, eski alan bitleri eşlemesi |
| Politika motoru | `server/access/policy.ts` | Saf karar fonksiyonları: `canSee`, `evaluate`, `allowedActions`, kapsam eşleme, gizlilik ve DENY kuralları |
| Özne derleyici | `server/access/subject.ts` | Kullanıcının etkin yetkilerini veritabanından toplar: rol atamaları, istisnalar, vekaletler, belge bazlı erişim, ortak alan üyeliği |
| Koruma katmanı | `server/access/guard.ts` | `loadDocumentAccess(id, userId, action)`: görünmeyen belge 404, yetkisiz işlem 403, durum uyuşmazlığı 409; ret nedeni denetim izine yazılır |
| İş akışı motoru | `server/access/workflow.ts` | Belge türü/birime göre adımlar, geçişler, görev ayrılığı, karar ve denetim kayıtları |
| Yönetim API'si | `server/routes/access.ts` | Birimler, roller, atamalar, istisnalar, vekalet, iş akışı tanımları (`/api/admin/access/*`, `/api/access/*`) |
| Arayüz | `app/access/access-admin.tsx`, `app/dms/document-detail.tsx` | Rol ve yetki yönetim ekranı; belge düğmeleri sunucunun döndürdüğü `access.actions` listesine bağlıdır |

## Roller ve izinler

Roller veritabanında izin grupları olarak tutulur (`AccessRole`, `AccessRolePermission`); yeni rol (Genel Müdür, Direktör, Denetçi, Hukuk, …) eklemek için kod değişikliği gerekmez. Migration ile gelen sistem rolleri:

| Rol | Gizlilik yetkisi | Öne çıkan izinler |
|---|---|---|
| ASISTAN (Departman asistanı) | 2 · Birim içi | oluşturma, kendi taslağını düzenleme/silme/gönderme, atanan belgeleri görüntüleme, not |
| SORUMLU (Departman sorumlusu) | 3 · Kısıtlı | birim belgelerini görüntüleme, havale, görev atama, inceleme, görüş, iade |
| UZMAN (Departman uzmanı) | 3 · Kısıtlı | birim taslaklarını düzenleme, kontrol (Kontrol edildi), görüş, iade, revizyon, departmana yönlendirme (gerekçe zorunlu) |
| MUDUR (Departman müdürü) | 4 · Gizli | nihai onay, ret, iptal, arşiv, paylaşım, belge erişimi yönetme, gizli belge görüntüleme, departmana yönlendirme (gerekçe zorunlu) |
| Sistem yöneticisi (`User.role = SYSTEM_ADMIN`) | — | `user.manage`, `role.manage`; belge içeriğine örtük erişimi yoktur (görev ayrılığı) |

Her izin bir **kapsam** ile verilir; kapsamlar iç içedir: `OWN` (kendi belgeleri) ⊂ `ASSIGNED` (kendisine atanan + kendi) ⊂ `TEAM` (rolün atandığı birim) ⊂ `UNIT` (birim ve alt birimleri) ⊂ `UNITS` (belirli birimler) ⊂ `ORGANIZATION` (kurum geneli). Kurum geneli rol ataması (`unitId = null`) tüm birimleri kapsar.

`user.manage` ve `role.manage` rollere atanamaz; yalnız sistem yöneticisine aittir. Departman müdürü dahi rolleri değiştiremez.

## Erişim kaynakları ve öncelik

1. **Rol atamaları** (`UserRoleAssignment`): kullanıcı × rol × birim; `validFrom`/`validUntil` ile geçerlilik penceresi.
2. **İstisnalar** (`UserPermissionOverride`): kullanıcıya özel `ALLOW` (geçici/özel yetki, gizlilik yetkisi en fazla 3) veya `DENY`. **DENY her zaman kazanır.**
3. **Vekalet** (`AccessDelegation`): devreden kişinin fiilen taşıdığı rol, tarih aralığında vekile geçer; isteğe bağlı izin alt kümesi. Süre bitince kendiliğinden düşer; işlem denetim izinde `onBehalfOfUserId` ve `actorRole = "… (vekaleten: …)"` ile görünür.
4. **Belge bazlı erişim** (`DocumentAccessGrant`): belirli belge için izin listesi + gizlilik yetkisi; `document.manage_access` sahibi verir, belgenin seviyesinden yüksek yetki devredemez.
5. **Ortak alan üyeliği** (eski izin bitleri): alan sahibi tüm belge izinlerini ve 5 gizlilik yetkisini, üyeler bitlerine göre (APPROVE → 4, EDIT → 3, aksi halde 2) alır. Birimsiz alanlarda da belgeye özel izinler ve atamayı kapsayan uygun roller ayrıca değerlendirilebilir.

## Gizlilik seviyeleri

| Seviye | Değer | Kim görür |
|---|---|---|
| 1 Genel | `PUBLIC` | görüntüleme kapsamındaki herkes |
| 2 Birim içi | `INTERNAL` | gizlilik yetkisi ≥ 2 |
| 3 Kısıtlı | `RESTRICTED` | gizlilik yetkisi ≥ 3 (sorumlu, uzman, müdür) |
| 4 Gizli | `CONFIDENTIAL` | gizlilik yetkisi ≥ 4 **ve** `document.view_confidential` |
| 5 Çok gizli | `TOP_SECRET` | gizlilik yetkisi 5 (özel rol veya belge bazlı erişim) ve gizli belge izni |

Belgeyi hazırlayan ve belgeye atanan kişinin gizlilik seviyesi kontrolünde istisnası vardır; yine de belgenin kapsamına uygun görüntüleme izni gerekir ve DENY geçerlidir. Atama kendi başına alan üyeliği veya genel görüntüleme izni yaratmaz. Rol adı tek başına yeterli değildir: Teknik Ofis müdürü, yalnız müdür olduğu için İnsan Kaynakları biriminin gizli belgesini göremez (birim eşleşmez).

Belge Kabul keşfi ve kayıt listesi de aynı belge görünürlük politikasını kullanır. Kullanıcı ortak alanın tamamına erişemese bile, yetkili olduğu kabul belgesini ilgili kabul ekranında görebilir. Belgeye özel görünüm diğer belgeleri, yükleme veya yönlendirme yönetimini açmaz. İzin sona erdiğinde ya da DENY uygulandığında kabul keşfi ve belge listesi yeniden değerlendirilir.

## Belge durumları ve iş akışı

Durumlar: `DRAFT` Taslak, `REVIEW` İncelemede, `CONTROL_PENDING` Kontrol bekliyor, `APPROVAL_PENDING` Onay bekliyor, `APPROVED` Onaylandı, `REJECTED` Reddedildi, `RETURNED` İade edildi, `IN_REVISION` Revizyonda, `CANCELLED` İptal edildi, `ARCHIVED` Arşivlendi.

- **Yönetilen belgeler**: birimli (departman) ortak alanlardaki belgeler `WorkflowDefinition` adımlarına bağlıdır. Akış seçimi: birim+tür > birim > tür > genel varsayılan. Migration ile gelen akışlar: *Standart* (Sorumlu incelemesi → Uzman kontrolü → Müdür onayı), *Fatura* (Uzman kontrolü → Müdür onayı), *Yazışma* (Müdür onayı). Son adım her zaman nihai onaydır; **Kontrol edildi ≠ Kurumsal olarak onaylandı**.
- **Birimsiz alanlar** (proje alanları, kişisel alanlar, belge kabul): eski tek adımlı akış korunur — `DRAFT → APPROVAL_PENDING → APPROVED/REJECTED/RETURNED`.
- İşlem → izin → izinli durumlar tablosu `server/access/catalog.ts` içindeki `documentActions` sözlüğündedir. Bekleyen durumlarda (`REVIEW`, `CONTROL_PENDING`, `APPROVAL_PENDING`) içerik değiştirilemez, yalnız görüş eklenir; iade/ret hazırlayana döner.
- **Görev ayrılığı** (sistem ayarı `separationOfDuties`, varsayılan açık): yönetilen belgede hazırlayan kişi nihai onayı veremez (`403 SEPARATION_OF_DUTIES`).

## Onaylı belge değiştirilemez

`APPROVED` belgenin mevcut sürümü hiçbir kullanıcı tarafından değiştirilemez (müdür dahil): `metadata`/`versions`/`rollback` uçları yönetilen belgede `409 DOCUMENT_APPROVED_LOCKED` döner. Değişiklik için **Revizyon oluştur** (`POST /api/dms/documents/:id/revise`): mevcut dosyadan yeni sürüm açılır, belge `IN_REVISION` olur, onaylı sürüm `releasedVersionId` olarak korunur ve iş akışı yeniden başlar. Eski sürümler hiçbir zaman silinmez.

## Silme politikası

- Taslak (`DRAFT`, iş akışına hiç girmemiş) yalnız hazırlayan tarafından yumuşak silinir (`deletedAt`); dosya ve sürüm kayıtları korunur.
- İş akışına girmiş belgeler silinmez; **iptal** (`CANCELLED`, gerekçe zorunlu) edilir ve arşivlenebilir.
- Onaylı ve arşivli belgeler normal kullanıcı tarafından fiziksel olarak silinemez; veritabanında kritik belgeler için DELETE yoktur.

## Denetim izi

Her kritik işlem yalnız eklenebilen `ActivityLog` tablosuna yazılır (veritabanı tetikleyicisi UPDATE/DELETE'i engeller). Belge kayıtları şu alanları taşır: kullanıcı, rol (`actorRole`), belge kimliği, belge sürümü (`documentVersion`), eski/yeni durum, zaman, IP, açıklama, gerekçe (`reason`) ve vekalet (`onBehalfOfUserId`). Yetkisiz istekler `REQUEST_DENIED` kaydına ret nedeniyle (`metadata.denial`) düşer. CSV dışa aktarımı (`/api/admin/activity/export`) bu sütunları içerir.

## API özeti

| Uç | İzin |
|---|---|
| `GET /api/dms/documents/:id` | `document.view` (+ gizlilik) — yanıtta `access.actions` |
| `POST …/submit`, `…/forward`, `…/control`, `…/decision`, `…/return`, `…/cancel`, `…/revise`, `…/archive`, `…/restore` | ilgili `document.*` izni + durum kuralı |
| `POST …/assign`, `GET …/assignees` | `document.assign` |
| `POST …/transfer`, `GET …/transfer-targets` | `document.transfer` (uzman ve müdür; gerekçe zorunlu; belge ve dosyaları hedef departmanın alanına taşınır, iş akışı orada taslak olarak yeniden başlar) |
| `GET/POST …/comments` | `document.comment` (görüş için `document.review`) |
| `GET/POST/DELETE …/grants` | `document.manage_access` |
| `DELETE /api/dms/documents/:id` | `document.delete_draft` (yalnız kendi taslağı) |
| `GET /api/dms/upload-targets` | belge oluşturulabilecek alanlar |
| `GET /api/access/me`, `/api/access/catalog`, `/api/access/users` | oturum |
| `POST/DELETE /api/access/delegations` | kendi rolünü devretme / iptal |
| `/api/admin/access/{units,roles,assignments,overrides,delegations,workflows}` | sistem yöneticisi |

## Veri modeli ve migration

`20260911180000_document_authorization` yeni enum değerlerini, tabloları (`OrganizationUnit`, `AccessRole`, `AccessRolePermission`, `UserRoleAssignment`, `UserPermissionOverride`, `AccessDelegation`, `DocumentAccessGrant`, `WorkflowDefinition`, `WorkflowStep`, `DocumentComment`) ve sütunları (`SharedSpace.unitId`, `Document.assigneeId/workflowId/workflowStep/cancelledAt/cancelReason/deletedAt`, `ActivityLog.actorRole/documentVersion/previousStatus/nextStatus/reason/onBehalfOfUserId`, `DocumentDecision.targetUserId/onBehalfOfUserId/fromStatus/toStatus`) ekler. `20260911180100_document_authorization_defaults` mevcut departman alanlarından birimleri türetir, sistem rollerini ve varsayılan akışları yükler, eski `REVIEW` belgelerini `APPROVAL_PENDING` yapar ve departman alanı üyeliklerini rol atamasına eşler (MANAGER→MUDUR, REVIEWER→SORUMLU, EDITOR→UZMAN, CONTRIBUTOR→ASISTAN). Mevcut veriler kaybolmaz.

## Yerel test

`npm run stack:local` departman kullanıcı seed'iyle (`server/scripts/seed-department-users.ts`) her departmana ünvanlı kullanıcılar ve rol atamaları oluşturur. Birim testleri `tests/unit/access-policy.test.ts`, entegrasyon testi `tests/integration/document-authorization.test.ts` (gerçek PostgreSQL + Nextcloud test çifti).
