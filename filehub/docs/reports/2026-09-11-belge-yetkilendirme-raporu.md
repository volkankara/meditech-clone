# Belge Yetkilendirme Sistemi — Uygulama Raporu

**Tarih:** 11 Eylül 2026 · **Dal:** `claude/authorization` (worktree) → ana çalışma kopyasına aktarıldı · **Durum:** uygulandı ve doğrulandı; commit edilmedi (kullanıcı kararı).

## 1. Özet

Belge Merkezi'ne, istenen tasarım belgesindeki (BYS/DYS mimarisi) gereksinimleri karşılayan bir **RBAC/ABAC hibrit yetkilendirme sistemi** eklendi. Karar artık yalnız ünvana göre değil; **rol + organizasyon birimi + belge gizlilik seviyesi + belge durumu + iş akışındaki görev + belge sahipliği** birlikte değerlendirilerek verilir. Roller kod içine sabitlenmedi: veritabanında izin grubu olarak tutulur ve sistem yöneticisi arayüzden yeni rol tanımlayabilir. Mevcut özellikler (dosya alanları, belge yükleme, OCR, arama, sözleşme incelemesi, belge kabul, eski tek adımlı onay akışı) korundu; tüm mevcut birim, entegrasyon ve uçtan uca testler güncel kodla geçiyor.

Tasarım ve işletme rehberi: `docs/authorization.md`. Belge Merkezi belgesi güncellendi: `docs/document-management.md`.

## 2. Gereksinim → uygulama eşlemesi

| # | Gereksinim | Uygulama |
|---|---|---|
| 1 | Temel roller (Asistan, Sorumlu, Uzman, Müdür, Sistem Yöneticisi), bağımsız yetkiler | `AccessRole` tablosu; migration ile ASISTAN/SORUMLU/UZMAN/MUDUR sistem rolleri; 24 ayrı izin anahtarı (`server/access/catalog.ts`). Sistem yöneticisi `User.role = SYSTEM_ADMIN` ile ayrı değerlendirilir. |
| 2–5 | Rol yetkileri | Varsayılan izinler prompt tablosuyla uyumlu: asistan oluşturur, kendi taslağını düzenler/siler/gönderir, atanan belgeleri görür, not ekler; onay/havale/iptal yetkisi yok. Sorumlu görüntüler, havale eder, görev atar, inceler, görüş bildirir, iade eder; nihai onay yok. Uzman kontrol eder (Kontrol edildi), düzenler, iade eder, müdür onayına gönderir; nihai onay yok. Müdür onaylar/reddeder/iade eder/iptal ve revizyon başlatır, gizli belgeleri görür; rol ve kullanıcı yönetemez. |
| 6 | Onaylı belge değiştirilemez | Yönetilen belgede `APPROVED` sürüm için üstveri/sürüm/geri alma `409 DOCUMENT_APPROVED_LOCKED`; `POST /revise` mevcut dosyadan yeni sürüm açar (`IN_REVISION`), onaylı sürüm `releasedVersionId` olarak korunur, akış yeniden başlar; sürümler asla silinmez. |
| 7 | 10 belge durumu | `DocumentStatus` enum genişletildi: DRAFT, REVIEW, CONTROL_PENDING, APPROVAL_PENDING, APPROVED, REJECTED, RETURNED, IN_REVISION, CANCELLED, ARCHIVED. İzinler duruma bağlı (`documentActions`). |
| 8 | 5 gizlilik seviyesi | `DocumentConfidentiality`: PUBLIC, INTERNAL, RESTRICTED, CONFIDENTIAL, TOP_SECRET. Rol gizlilik yetkisi (1–5) + `document.view_confidential`; birim eşleşmesi zorunlu (Satın Alma müdürü İK gizli belgesini göremez). |
| 9 | Erişim kapsamları | `AccessScope`: OWN, ASSIGNED, TEAM, UNIT, UNITS, ORGANIZATION (+ belge bazlı `DocumentAccessGrant`). `DOCUMENT_VIEW + OWN/ASSIGNED/UNIT/ORGANIZATION` modeli aynen. |
| 10 | Başlangıç yetki matrisi | Migration seed'i + `tests/unit/access-policy.test.ts` matrisi doğrular. |
| 11 | Permission tabanlı mimari | Katalog `document.create … role.manage`; roller izin grupları; yeni rol için kod değişikliği gerekmez. `user.manage`/`role.manage` yalnız sistem yöneticisine. |
| 12 | Dinamik iş akışı | `WorkflowDefinition`/`WorkflowStep`; belge türü ve birime göre seçim (birim+tür > birim > tür > varsayılan). Seed: Standart (Sorumlu → Uzman → Müdür), Fatura (Uzman → Müdür), Yazışma (Müdür). Yönetim ekranından adımlar düzenlenir. |
| 13 | Audit log | `ActivityLog` yalnız eklenebilir (mevcut tetikleyici); yeni sütunlar: `actorRole`, `documentVersion`, `previousStatus`, `nextStatus`, `reason`, `onBehalfOfUserId`. CSV dışa aktarımına eklendi. Örnek kayıt: kullanıcı · rol · belge · sürüm · işlem · eski→yeni durum · gerekçe. |
| 14 | Silme politikası | Taslak yumuşak silme (`deletedAt`, yalnız hazırlayan, iş akışına girmemiş); diğerleri iptal (`CANCELLED`); onaylı/arşivli belge silinemez; fiziksel DELETE yok. |
| 15 | Backend yetki kontrolü | `server/access/guard.ts`: her uç `loadDocumentAccess(id, user, action)`; 404 (görünmez), 403 `PERMISSION_DENIED`, 409 (durum/kapalı alan/kilit). Ret nedeni `REQUEST_DENIED` denetim kaydına yazılır. |
| 16 | Arayüz davranışı | Belge detayındaki düğmeler sunucunun `access.actions` listesine bağlı: asistan onay/ret/iptal/erişim düğmelerini görmez; müdür duruma göre Onayla/Reddet/İade et/Havale et/Revizyon oluştur görür. |
| 17 | Yetki yönetim paneli | "Roller ve Yetkiler" ekranı (`app/access/access-admin.tsx`): rol oluşturma/düzenleme, izin ve kapsam atama, gizlilik yetkisi, birim bazlı atama, kullanıcıya özel istisna (ALLOW/DENY), geçici yetki (başlangıç/bitiş), vekalet, iş akışı tanımları, birimler. |
| 18 | Vekalet | `AccessDelegation`: devreden, vekil, rol, birim, tarih aralığı, izin alt kümesi, gerekçe; süre bitince kendiliğinden düşer; vekaleten işlem denetim izinde `onBehalfOfUserId` ve "… (vekaleten: …)" rol etiketiyle görünür. Ayarlar ekranında kullanıcı kendi rolünü devredebilir. |
| 19 | Güvenlik prensipleri | Least privilege (varsayılan izinler dar, kapsamlı), separation of duties (sistem ayarı, yönetilen belgede hazırlayan onaylayamaz), default deny (motor), immutable audit (tetikleyici), version control (revizyon), backend authorization (guard). |

Uygulama görevleri 1–16 tamamlandı; 17. madde prompt'ta kesik gelmişti ("Yetkisiz…"): yetkisiz istekler `REQUEST_DENIED` kaydıyla ret nedeni dahil loglanır.

## 3. Mimari ve dosyalar

**Yeni:** `server/access/{catalog,policy,subject,guard,workflow,units}.ts`, `server/routes/access.ts`, `app/access/access-admin.tsx`, `prisma/migrations/20260911180000_document_authorization`, `prisma/migrations/20260911180100_document_authorization_defaults`, `docs/authorization.md`, `tests/unit/access-policy.test.ts`, `tests/integration/document-authorization.test.ts`.

**Değişen:** `prisma/schema.prisma`, `server/services/{documents,audit,settings,spaces,intake}.ts`, `server/routes/{documents,contract-reviews,management}.ts`, `server/dms/domain.ts`, `server/app.ts`, `server/types/fastify.d.ts`, `server/scripts/seed-department-users.ts`, `app/dms/{shared,document-detail,documents-view,contract-review}.tsx`, `app/dms.css`, `app/portal-app.tsx`, `vite.config.ts`, `scripts/local-stack.mjs`, `tests/unit/dms-domain.test.ts`, `README.md`, `docs/development.md`, `docs/document-management.md`.

**Veri modeli (yeni tablolar):** `OrganizationUnit`, `AccessRole`, `AccessRolePermission`, `UserRoleAssignment`, `UserPermissionOverride`, `AccessDelegation`, `DocumentAccessGrant`, `WorkflowDefinition`, `WorkflowStep`, `DocumentComment`. **Yeni sütunlar:** `SharedSpace.unitId`; `Document.assigneeId/workflowId/workflowStep/cancelledAt/cancelReason/deletedAt`; `DocumentDecision.targetUserId/onBehalfOfUserId/fromStatus/toStatus`; `ActivityLog.actorRole/documentVersion/previousStatus/nextStatus/reason/onBehalfOfUserId`.

## 4. Mevcut veriye etkisi (kayıpsız geçiş)

- Departman ortak alanlarından (`SharedSpace.department`) birimler türetilir ve alanlar bağlanır.
- Departman alanı üyelikleri rol atamasına eşlenir: MANAGER→MUDUR, REVIEWER→SORUMLU, EDITOR→UZMAN, CONTRIBUTOR→ASISTAN (VIEWER/CUSTOM eşlenmez). Ortak alan üyeliği dosya erişimi için aynen sürer.
- Eski tek adımlı akıştaki `REVIEW` belgeler `APPROVAL_PENDING` olur (anlam aynı: nihai onay bekliyor; arayüz etiketi "Onay bekliyor").
- Mevcut `INTERNAL`/`CONFIDENTIAL` değerleri korunur (Birim içi / Gizli).
- Departman kullanıcı seed'i (`npm run stack:local` ile otomatik) artık ünvan rollerini atar ve **sorumlu üyeliğini REVIEWER'dan VIEWER'a** çeker; böylece eski `APPROVE` biti üzerinden onay yetkisi sızmaz.
- Birimsiz alanlarda (proje alanları, kişisel alanlar, belge kabul) gizlilik seviyesi artık üyelik rolüne göre uygulanır: EDITOR seviye 3'e kadar, REVIEWER/MANAGER 4, alan sahibi 5.

## 5. Doğrulama

| Katman | Sonuç |
|---|---|
| Tip denetimi (`tsc --noEmit`) ve ESLint (tüm proje) | Temiz |
| Birim testleri (`tsx --test tests/unit/*.test.ts`) | 53/53 geçti (yeni: `access-policy.test.ts` 9 senaryo: varsayılan ret, hiyerarşi, onaylı belge kilidi, gizlilik, birim sınırı, DENY istisnası, kapalı alan/saklama kilidi, eski bit eşlemesi, rol matrisi) |
| Entegrasyon (izole gömülü PostgreSQL + Nextcloud test çifti, sıfır veritabanına migration) | 5/5 geçti: `document-authorization` (asistan → sorumlu havale → uzman kontrol → müdür iade → yeniden gönderim → görev ayrılığı reddi → DENY istisnası → vekaleten onay → onaylı sürüm kilidi → revizyon → çok gizli/gizli görünürlük → belge bazlı erişim → sistem yöneticisi sınırı → iptal → taslak silme → CSV ve REQUEST_DENIED), `document-lifecycle`, `user-lifecycle`, `access-matrix` (2 test) |
| Uçtan uca (Playwright, izole yığın `localhost:3003`) | 13/13 geçti (admin, auth ×4, documents ×6, intake, spaces-files). İlk turda iki uyumsuzluk çıktı ve giderildi: durum geçişi bildirim metni eski sabit önekle ("Belge durumu güncellendi.") korundu, onaylı sürüm uyarı cümlesi eski metniyle bırakıldı. Ayrıca yönetici oturumuyla "Roller ve Yetkiler" ekranı (rol listesi, izin/kapsam matrisi, iş akışı düzenleyici) ve belge detayındaki iş akışı adım göstergesi tarayıcıda elle doğrulandı. |
| Migration'lar | İki yeni migration boş veritabanına ve seed verisine sorunsuz uygulandı (`prisma migrate deploy`) |

Doğrulama, kullanıcının çalışan yığınına dokunmadan OneDrive dışındaki bir worktree'de ve ayrı portlarda (PostgreSQL 5434, Nextcloud çifti 8082, API 4101, web 3003) yapıldı.

## 6. Bilinçli sınırlar ve sonraki adımlar

- **Belge türü bazlı erişim** iş akışı düzeyinde var (türe göre akış), izin düzeyinde yok: bir rolün izinleri belge türüne göre kısıtlanamıyor. Sonraki adım: `AccessRolePermission`/`UserPermissionOverride` üzerine isteğe bağlı `documentTypes` süzgeci.
- **Ekip (TEAM) kapsamı** alt birim olarak modellendi (`OrganizationUnit.parentId`); ekipler birim ağacında alt birim olarak tanımlanır.
- **Görev ayrılığı** sistem ayarıdır ve yalnız birimli alanlardaki belgelerde uygulanır; birimsiz alanlardaki eski akışta alan sahibi kendi belgesini onaylayabilir (mevcut uçtan uca test bu davranışı bekler).
- Hukuk, Genel Müdür, Denetçi gibi ek roller seed edilmedi; yönetim ekranından tanımlanır (örneğin Sözleşme akışı için Hukuk adımı).
- `document.print` ve `document.share` izinleri katalogda ve rollerde var; arayüzde yazdırma ayrı bir işlem değil (indirme/önizleme), paylaşım eski dış paylaşım özelliğiyle sınırlı.
- Vekalet, devreden kişinin fiilen taşıdığı rolle sınırlıdır; sistem yöneticisi rolleri devredilemez.

## 7. Devreye alma

1. Çalışan yerel yığını durdurup yeniden başlatın: `npm run stack:local` — migration'lar uygulanır, birimler/roller/akışlar yüklenir, departman kullanıcılarına roller atanır.
2. Sistem yöneticisiyle "Roller ve Yetkiler" ekranından rolleri, atamaları ve iş akışlarını gözden geçirin; gerekirse Ayarlar → Görev ayrılığı politikasını kapatın/açın.
3. Belge Merkezi'nde departman kullanıcılarıyla akışı deneyin: asistan yükler ve incelemeye gönderir → sorumlu havale eder → uzman "Kontrol edildi" der → müdür onaylar; onaylı belgede "Revizyon oluştur" ile yeni sürüm açılır.
