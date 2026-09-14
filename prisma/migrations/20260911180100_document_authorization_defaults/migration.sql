-- Belge yetkilendirme varsayılanları ve mevcut veri eşlemesi. Ayrı migration: önceki migration'da eklenen enum değerleri
-- (CONTROL_PENDING, APPROVAL_PENDING, PUBLIC, ...) ancak yeni bir transaction içinde kullanılabilir.
-- Tümü idempotenttir; tekrar çalıştırılması yeni kayıt üretmez.

-- 1) Organizasyon birimleri: mevcut departman alanlarından (SharedSpace.department) türetilir ve alanlara bağlanır.
INSERT INTO "OrganizationUnit" ("id", "name", "createdAt", "updatedAt")
SELECT gen_random_uuid(), d."department", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM (SELECT DISTINCT "department" FROM "SharedSpace" WHERE "department" IS NOT NULL AND "department" <> '') AS d
ON CONFLICT ("name") DO NOTHING;

UPDATE "SharedSpace" AS s
SET "unitId" = u."id"
FROM "OrganizationUnit" AS u
WHERE s."department" = u."name" AND s."unitId" IS NULL;

-- 2) Varsayılan roller (sistem rolleri silinemez; izinleri ve gizlilik yetkisi yönetim ekranından değiştirilebilir).
INSERT INTO "AccessRole" ("id", "key", "name", "description", "clearance", "isSystem", "createdAt", "updatedAt") VALUES
  (gen_random_uuid(), 'ASISTAN', 'Departman asistanı', 'Belge hazırlama ve operasyon: belge oluşturur, kendi taslaklarını düzenler, ek yükler, not ekler ve incelemeye gönderir.', 2, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'SORUMLU', 'Departman sorumlusu', 'Operasyon ve iş dağıtımı: birim belgelerini görüntüler, havale eder, görev atar, inceler, görüş bildirir, iade eder ve sonraki aşamaya gönderir.', 3, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'UZMAN', 'Departman uzmanı', 'Teknik ve içerik doğruluğu: taslakları düzenler, kontrol eder (Kontrol edildi), görüş bildirir, iade eder ve müdür onayına gönderir.', 3, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'MUDUR', 'Departman müdürü', 'Birimin karar ve nihai onay makamı: onaylar, reddeder, iade eder, iptal ve revizyon başlatır, birim belgelerine tam erişir; gizli belgeleri görüntüler.', 4, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

-- 3) Rol izinleri: (izin, kapsam). Kapsamlar iç içedir: OWN ⊂ ASSIGNED ⊂ TEAM ⊂ UNIT ⊂ UNITS ⊂ ORGANIZATION.
INSERT INTO "AccessRolePermission" ("id", "roleId", "permission", "scope")
SELECT gen_random_uuid(), r."id", p.permission, p.scope::"AccessScope"
FROM (VALUES
  ('ASISTAN', 'document.create', 'UNIT'),
  ('ASISTAN', 'document.view', 'ASSIGNED'),
  ('ASISTAN', 'document.view_history', 'ASSIGNED'),
  ('ASISTAN', 'document.download', 'ASSIGNED'),
  ('ASISTAN', 'document.print', 'ASSIGNED'),
  ('ASISTAN', 'document.edit', 'OWN'),
  ('ASISTAN', 'document.delete_draft', 'OWN'),
  ('ASISTAN', 'document.submit', 'OWN'),
  ('ASISTAN', 'document.comment', 'ASSIGNED'),

  ('SORUMLU', 'document.create', 'UNIT'),
  ('SORUMLU', 'document.view', 'UNIT'),
  ('SORUMLU', 'document.view_history', 'UNIT'),
  ('SORUMLU', 'document.download', 'UNIT'),
  ('SORUMLU', 'document.print', 'UNIT'),
  ('SORUMLU', 'document.edit', 'OWN'),
  ('SORUMLU', 'document.delete_draft', 'OWN'),
  ('SORUMLU', 'document.submit', 'UNIT'),
  ('SORUMLU', 'document.forward', 'UNIT'),
  ('SORUMLU', 'document.assign', 'UNIT'),
  ('SORUMLU', 'document.comment', 'UNIT'),
  ('SORUMLU', 'document.review', 'UNIT'),
  ('SORUMLU', 'document.return', 'UNIT'),

  ('UZMAN', 'document.create', 'UNIT'),
  ('UZMAN', 'document.view', 'UNIT'),
  ('UZMAN', 'document.view_history', 'UNIT'),
  ('UZMAN', 'document.download', 'UNIT'),
  ('UZMAN', 'document.print', 'UNIT'),
  ('UZMAN', 'document.edit', 'UNIT'),
  ('UZMAN', 'document.delete_draft', 'OWN'),
  ('UZMAN', 'document.submit', 'UNIT'),
  ('UZMAN', 'document.forward', 'UNIT'),
  ('UZMAN', 'document.assign', 'UNIT'),
  ('UZMAN', 'document.comment', 'UNIT'),
  ('UZMAN', 'document.review', 'UNIT'),
  ('UZMAN', 'document.control', 'UNIT'),
  ('UZMAN', 'document.return', 'UNIT'),
  ('UZMAN', 'document.revise', 'UNIT'),

  ('MUDUR', 'document.create', 'UNIT'),
  ('MUDUR', 'document.view', 'UNIT'),
  ('MUDUR', 'document.view_history', 'UNIT'),
  ('MUDUR', 'document.view_confidential', 'UNIT'),
  ('MUDUR', 'document.download', 'UNIT'),
  ('MUDUR', 'document.print', 'UNIT'),
  ('MUDUR', 'document.edit', 'UNIT'),
  ('MUDUR', 'document.delete_draft', 'OWN'),
  ('MUDUR', 'document.submit', 'UNIT'),
  ('MUDUR', 'document.forward', 'UNIT'),
  ('MUDUR', 'document.assign', 'UNIT'),
  ('MUDUR', 'document.comment', 'UNIT'),
  ('MUDUR', 'document.review', 'UNIT'),
  ('MUDUR', 'document.control', 'UNIT'),
  ('MUDUR', 'document.return', 'UNIT'),
  ('MUDUR', 'document.approve', 'UNIT'),
  ('MUDUR', 'document.reject', 'UNIT'),
  ('MUDUR', 'document.cancel', 'UNIT'),
  ('MUDUR', 'document.revise', 'UNIT'),
  ('MUDUR', 'document.archive', 'UNIT'),
  ('MUDUR', 'document.share', 'UNIT'),
  ('MUDUR', 'document.manage_access', 'UNIT')
) AS p(role_key, permission, scope)
JOIN "AccessRole" AS r ON r."key" = p.role_key
ON CONFLICT ("roleId", "permission") DO NOTHING;

-- 4) Varsayılan iş akışları: belge türüne göre farklı adımlar; belirli türü olmayan belgeler standart akışı kullanır.
INSERT INTO "WorkflowDefinition" ("id", "key", "name", "description", "documentType", "unitId", "active", "createdAt", "updatedAt") VALUES
  (gen_random_uuid(), 'varsayilan', 'Standart onay akışı', 'Asistan hazırlar → Sorumlu inceler ve yönlendirir → Uzman kontrol eder → Müdür onaylar.', NULL, NULL, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'fatura', 'Fatura akışı', 'Asistan hazırlar → Uzman kontrol eder → Müdür onaylar.', 'Fatura', NULL, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'yazisma', 'İç yazışma akışı', 'Asistan hazırlar → Müdür onaylar.', 'Yazışma', NULL, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "WorkflowStep" ("id", "workflowId", "order", "name", "status", "permission", "roleId")
SELECT gen_random_uuid(), w."id", s.step_order, s.step_name, s.step_status::"DocumentStatus", s.step_permission, r."id"
FROM (VALUES
  ('varsayilan', 1, 'Sorumlu incelemesi', 'REVIEW', 'document.review', 'SORUMLU'),
  ('varsayilan', 2, 'Uzman kontrolü', 'CONTROL_PENDING', 'document.control', 'UZMAN'),
  ('varsayilan', 3, 'Müdür onayı', 'APPROVAL_PENDING', 'document.approve', 'MUDUR'),
  ('fatura', 1, 'Uzman kontrolü', 'CONTROL_PENDING', 'document.control', 'UZMAN'),
  ('fatura', 2, 'Müdür onayı', 'APPROVAL_PENDING', 'document.approve', 'MUDUR'),
  ('yazisma', 1, 'Müdür onayı', 'APPROVAL_PENDING', 'document.approve', 'MUDUR')
) AS s(workflow_key, step_order, step_name, step_status, step_permission, role_key)
JOIN "WorkflowDefinition" AS w ON w."key" = s.workflow_key
LEFT JOIN "AccessRole" AS r ON r."key" = s.role_key
ON CONFLICT ("workflowId", "order") DO NOTHING;

-- 5) Eski tek adımlı akışta "REVIEW" nihai onay beklemeyi ifade ediyordu; yeni modelde bu durum APPROVAL_PENDING'dir.
UPDATE "Document" SET "status" = 'APPROVAL_PENDING' WHERE "status" = 'REVIEW';

-- 6) Departman ortak alanlarındaki mevcut üyelikler birim bazlı rol atamasına eşlenir (VIEWER/CUSTOM eşlenmez).
INSERT INTO "UserRoleAssignment" ("id", "userId", "roleId", "unitId", "validFrom", "reason", "createdAt")
SELECT gen_random_uuid(), m."userId", r."id", s."unitId", CURRENT_TIMESTAMP, 'Mevcut ortak alan üyeliğinden türetildi (migration)', CURRENT_TIMESTAMP
FROM "SpaceMember" AS m
JOIN "SharedSpace" AS s ON s."id" = m."spaceId" AND s."kind" = 'SHARED' AND s."unitId" IS NOT NULL AND s."deletedAt" IS NULL
JOIN "AccessRole" AS r ON r."key" = CASE m."role"
  WHEN 'MANAGER' THEN 'MUDUR'
  WHEN 'REVIEWER' THEN 'SORUMLU'
  WHEN 'EDITOR' THEN 'UZMAN'
  WHEN 'CONTRIBUTOR' THEN 'ASISTAN'
  ELSE NULL END
WHERE NOT EXISTS (
  SELECT 1 FROM "UserRoleAssignment" AS a
  WHERE a."userId" = m."userId" AND a."roleId" = r."id" AND a."unitId" = s."unitId" AND a."revokedAt" IS NULL
);
