-- Departmanlar arası yönlendirme: uzman ve müdür belgeyi gerekçesiyle başka departmanın ortak alanına taşıyabilir.
-- Karar türü TRANSFER eklenir; sistem rolleri UZMAN ve MUDUR'a document.transfer izni (birim kapsamı) verilir.
ALTER TYPE "DocumentDecisionAction" ADD VALUE IF NOT EXISTS 'TRANSFER';

INSERT INTO "AccessRolePermission" ("id", "roleId", "permission", "scope")
SELECT gen_random_uuid(), r."id", 'document.transfer', 'UNIT'::"AccessScope"
FROM "AccessRole" AS r
WHERE r."key" IN ('UZMAN', 'MUDUR') AND r."isSystem" = true
ON CONFLICT ("roleId", "permission") DO NOTHING;

UPDATE "AccessRole" SET "description" = 'Teknik ve içerik doğruluğu: taslakları düzenler, kontrol eder (Kontrol edildi), görüş bildirir, iade eder, müdür onayına gönderir ve belgeyi gerekçesiyle başka departmana yönlendirir.', "updatedAt" = timezone('utc', now())
WHERE "key" = 'UZMAN' AND "isSystem" = true;
UPDATE "AccessRole" SET "description" = 'Birimin karar ve nihai onay makamı: onaylar, reddeder, iade eder, iptal ve revizyon başlatır, belgeyi gerekçesiyle başka departmana yönlendirir, birim belgelerine tam erişir; gizli belgeleri görüntüler.', "updatedAt" = timezone('utc', now())
WHERE "key" = 'MUDUR' AND "isSystem" = true;
