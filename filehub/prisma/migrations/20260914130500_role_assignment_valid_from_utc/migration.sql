-- 20260911180100_document_authorization_defaults migration'ı türetilmiş rol atamalarını ve varsayılan kayıtları
-- CURRENT_TIMESTAMP ile "timestamp without time zone" sütunlarına yazdı. Sunucu saat dilimi UTC değilse (ör. Europe/Istanbul)
-- bu değer Prisma'nın beklediği UTC yerine yerel duvar saatidir; rol atamaları saat farkı kadar "ileri tarihli" kalır ve
-- birim rolleri (dolayısıyla görev atama adayları, iş akışı yetkileri) o süre boyunca etkisiz olur. UTC "şimdi"yi aşan
-- başlangıç ve oluşturma zamanları UTC "şimdi"ye çekilir; Prisma üzerinden yazılmış (doğru) kayıtlar değişmez.
-- Ham SQL ile zaman yazarken timezone('utc', now()) kullanın.
UPDATE "UserRoleAssignment"
SET "validFrom" = LEAST("validFrom", timezone('utc', now())),
    "createdAt" = LEAST("createdAt", timezone('utc', now()))
WHERE "validFrom" > timezone('utc', now()) OR "createdAt" > timezone('utc', now());

UPDATE "OrganizationUnit"
SET "createdAt" = LEAST("createdAt", timezone('utc', now())),
    "updatedAt" = LEAST("updatedAt", timezone('utc', now()))
WHERE "createdAt" > timezone('utc', now()) OR "updatedAt" > timezone('utc', now());

UPDATE "AccessRole"
SET "createdAt" = LEAST("createdAt", timezone('utc', now())),
    "updatedAt" = LEAST("updatedAt", timezone('utc', now()))
WHERE "createdAt" > timezone('utc', now()) OR "updatedAt" > timezone('utc', now());

UPDATE "WorkflowDefinition"
SET "createdAt" = LEAST("createdAt", timezone('utc', now())),
    "updatedAt" = LEAST("updatedAt", timezone('utc', now()))
WHERE "createdAt" > timezone('utc', now()) OR "updatedAt" > timezone('utc', now());
