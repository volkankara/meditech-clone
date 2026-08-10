-- Platform administration is intentionally separate from shared-space content access.
ALTER TYPE "UserRole" RENAME VALUE 'ADMIN' TO 'SYSTEM_ADMIN';
