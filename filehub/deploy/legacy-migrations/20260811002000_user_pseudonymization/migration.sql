UPDATE "User"
SET
  "username" = 'deleted-' || "id"::text,
  "email" = NULL,
  "displayName" = 'Silinmiş Kullanıcı',
  "nextcloudUserId" = NULL
WHERE "deletedAt" IS NOT NULL;
