import type { AppConfig } from "../config.js";
import { prisma } from "../lib/prisma.js";

export type EffectiveSystemSettings = {
  sessionTtlHours: number;
  maxUploadSizeBytes: string;
  maxConcurrentUploads: number;
  maxSharedSpacesPerUser: number;
  defaultUserQuotaBytes: string;
  archiveEnabled: boolean;
  publicSharingEnabled: boolean;
  storageWarningPercent: number;
  storageCriticalPercent: number;
  /** Görev ayrılığı: iş akışına bağlı belgede hazırlayan kişi nihai onayı veremez. */
  separationOfDuties: boolean;
  /** Belge kabulde yapay zekâ sınıflandırması; OPENAI_API_KEY tanımlı değilse kurallar kullanılır. */
  aiClassification: boolean;
};

export const settingKeys = [
  "sessionTtlHours",
  "maxUploadSizeBytes",
  "maxConcurrentUploads",
  "maxSharedSpacesPerUser",
  "defaultUserQuotaBytes",
  "archiveEnabled",
  "publicSharingEnabled",
  "storageWarningPercent",
  "storageCriticalPercent",
  "separationOfDuties",
  "aiClassification",
] as const;

export async function getEffectiveSystemSettings(config: AppConfig): Promise<EffectiveSystemSettings> {
  const rows = await prisma.systemSetting.findMany({ where: { key: { in: [...settingKeys] } } });
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const numeric = (key: string, fallback: number) => Number(stored.get(key) ?? fallback);
  const string = (key: string, fallback: string) => String(stored.get(key) ?? fallback);
  const boolean = (key: string, fallback: boolean) => stored.has(key) ? Boolean(stored.get(key)) : fallback;
  return {
    sessionTtlHours: numeric("sessionTtlHours", config.SESSION_TTL_HOURS),
    maxUploadSizeBytes: string("maxUploadSizeBytes", String(config.MAX_UPLOAD_SIZE_BYTES)),
    maxConcurrentUploads: numeric("maxConcurrentUploads", config.MAX_CONCURRENT_UPLOADS),
    maxSharedSpacesPerUser: numeric("maxSharedSpacesPerUser", config.MAX_SHARED_SPACES_PER_USER),
    defaultUserQuotaBytes: string("defaultUserQuotaBytes", String(config.DEFAULT_USER_QUOTA_BYTES)),
    archiveEnabled: boolean("archiveEnabled", config.ARCHIVE_ENABLED),
    publicSharingEnabled: boolean("publicSharingEnabled", true),
    storageWarningPercent: numeric("storageWarningPercent", config.STORAGE_WARNING_PERCENT),
    storageCriticalPercent: numeric("storageCriticalPercent", config.STORAGE_CRITICAL_PERCENT),
    separationOfDuties: boolean("separationOfDuties", true),
    aiClassification: boolean("aiClassification", true),
  };
}
