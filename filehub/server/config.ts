import { z } from "zod";

const booleanString = z.enum(["true", "false"]).transform((value) => value === "true");
const optionalSecret = z.preprocess((value) => value === "" ? undefined : value, z.string().min(1).optional());
// Portable sockaddr_un limit: macOS permits 103 path bytes plus the terminator (Linux permits more).
const optionalUnixSocket = z.preprocess((value) => value === "" ? undefined : value, z.string()
  .refine((value) => value.startsWith("/") && !value.includes("\0") && Buffer.byteLength(value, "utf8") <= 103, "Mutlak, NUL içermeyen, en fazla 103 UTF-8 baytlık Unix socket yolu gerekli.").optional());

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4100),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(25_000),
  DATABASE_URL: z.string().min(1),
  NEXTCLOUD_URL: z.string().url(),
  NEXTCLOUD_SERVICE_USER: z.string().min(1),
  NEXTCLOUD_SERVICE_PASSWORD: z.string().min(1),
  NEXTCLOUD_SERVICE_GROUP: z.string().min(1).default("filehub-service"),
  NEXTCLOUD_ADMIN_USER: optionalSecret,
  NEXTCLOUD_ADMIN_PASSWORD: optionalSecret,
  SESSION_COOKIE_NAME: z.string().min(1).default("fh_session"),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  MAX_UPLOAD_SIZE_BYTES: z.coerce.number().int().min(5 * 1024 * 1024).default(10 * 1024 ** 3),
  UPLOAD_CHUNK_SIZE_BYTES: z.coerce.number().int().min(5 * 1024 * 1024).max(5 * 1024 ** 3).default(10 * 1024 ** 2),
  MAX_CONCURRENT_UPLOADS: z.coerce.number().int().min(1).max(10).default(3),
  MAX_SHARED_SPACES_PER_USER: z.coerce.number().int().min(1).max(100).default(10),
  DEFAULT_USER_QUOTA_BYTES: z.coerce.number().int().positive().default(50 * 1024 ** 3),
  STORAGE_WARNING_PERCENT: z.coerce.number().int().min(1).max(99).default(80),
  STORAGE_CRITICAL_PERCENT: z.coerce.number().int().min(1).max(99).default(90),
  STORAGE_BLOCK_PERCENT: z.coerce.number().int().min(1).max(100).default(95),
  ARCHIVE_ENABLED: booleanString.default(true),
  ARCHIVE_MAX_SIZE_BYTES: z.coerce.number().int().positive().default(20 * 1024 ** 3),
  // Only an explicit operator capacity may replace an unavailable/unlimited provider quota.
  ARCHIVE_SERVICE_CAPACITY_BYTES: z.preprocess((value) => value === "" ? undefined : value, z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional()),
  PUBLIC_APP_URL: z.string().url(),
  MEDITECH_PORTAL_URL: optionalSecret,
  TRUST_PROXY: booleanString.default(false),
  // IP başına hız sınırları; yerel test yığını yüksek değerler verir, üretimde varsayılanlar korunur.
  RATE_LIMIT_GLOBAL_MAX: z.coerce.number().int().min(1).default(240),
  RATE_LIMIT_LOGIN_MAX: z.coerce.number().int().min(1).default(10),
  RATE_LIMIT_DOCUMENT_UPLOAD_MAX: z.coerce.number().int().min(1).max(10000).default(120),
  ERP_AUTH_ENABLED: booleanString.default(false),
  ERP_API_URL: z.preprocess((value) => value === "" ? undefined : value, z.string().url().optional()),
  ERP_SSO_SECRET: optionalSecret,
  ERP_COMPANY_LOOKUP_ENABLED: booleanString.default(false),
  ERP_COMPANY_READ_TOKEN: optionalSecret,
  ERP_COMPANY_TENANT_ID: z.preprocess((value) => value === "" ? undefined : value, z.string().uuid().optional()),
  STEP_UP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  // Belge Merkezi: tek belge dosyası sınırı, sözleşme incelemesi ve Gmail belge kabul bağlantısı.
  DMS_MAX_DOCUMENT_BYTES: z.coerce.number().int().min(1024 * 1024).max(200 * 1024 ** 2).default(20 * 1024 ** 2),
  DMS_MAX_CONCURRENT_UPLOADS: z.coerce.number().int().min(1).max(2).default(2),
  DMS_MAX_PENDING_UPLOADS: z.coerce.number().int().min(0).max(64).default(32),
  DMS_UPLOAD_QUEUE_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(5000),
  DMS_UPLOAD_RECEIVE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(120_000),
  DMS_MALWARE_SCANNER_MODE: z.enum(["disabled", "clamav", "development"]).default("disabled"),
  DMS_CLAMAV_HOST: z.string().trim().min(1).default("127.0.0.1"),
  DMS_CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
  DMS_CLAMAV_SOCKET: optionalUnixSocket,
  DMS_CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  DMS_SERVER_PROCESSING_ENABLED: booleanString.default(false),
  DMS_PROCESSING_TIMEOUT_MS: z.coerce.number().int().min(1000).max(1_800_000).default(300_000),
  DMS_PROCESSING_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  DMS_OCR_LANGUAGE_PATH: z.string().min(1).default("public/processors/lang"),
  // Deployment opt-in is separate from credentials and editable UI policy; unused services stay closed.
  DMS_CONTRACT_REVIEW_ENABLED: booleanString.default(false),
  DMS_AI_CLASSIFICATION_ENABLED: booleanString.default(false),
  DMS_GMAIL_INTAKE_ENABLED: booleanString.default(false),
  OPENAI_API_KEY: optionalSecret,
  OPENAI_CONTRACT_MODEL: z.string().min(1).default("gpt-5.4"),
  // Sınıflandırma için deployment bayrağı, OPENAI_API_KEY ve sistem ayarı aiClassification birlikte gerekir.
  OPENAI_CLASSIFICATION_MODEL: z.string().min(1).default("gpt-5.4"),
  GOOGLE_CLIENT_ID: optionalSecret,
  GOOGLE_CLIENT_SECRET: optionalSecret,
  GOOGLE_REFRESH_TOKEN: optionalSecret,
  GMAIL_LABEL_ID: optionalSecret,
  GMAIL_MAILBOX: optionalSecret,
  GMAIL_INTAKE_SPACE_ID: z.preprocess((value) => value === "" ? undefined : value, z.string().uuid().optional()),
  // Yerel geliştirme yığını: giriş ekranında gösterilen ve tek tıkla doldurulan test yöneticisi bilgileri.
  // Yalnız NODE_ENV production dışındayken dikkate alınır; üretimde tanımlı olsa bile yok sayılır.
  DEV_LOGIN_HINT_USERNAME: optionalSecret,
  DEV_LOGIN_HINT_PASSWORD: optionalSecret,
  // Yerel yığının seed ettiği departman test kullanıcıları (JSON: [{ username, password }]); giriş ekranında listelenir.
  DEV_LOGIN_HINT_USERS: optionalSecret,
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join(", ");
    throw new Error(`Geçersiz ortam ayarı: ${details}`);
  }

  if (!(parsed.data.STORAGE_WARNING_PERCENT < parsed.data.STORAGE_CRITICAL_PERCENT &&
        parsed.data.STORAGE_CRITICAL_PERCENT < parsed.data.STORAGE_BLOCK_PERCENT)) {
    throw new Error("Storage eşikleri warning < critical < block sırasını izlemelidir.");
  }

  const data = parsed.data;
  if (data.ERP_COMPANY_LOOKUP_ENABLED && (!data.ERP_API_URL || !data.ERP_COMPANY_READ_TOKEN || !data.ERP_COMPANY_TENANT_ID || /\s/.test(data.ERP_COMPANY_READ_TOKEN))) {
    throw new Error("ERP firma aramasi icin ERP_API_URL, ERP_COMPANY_READ_TOKEN ve ERP_COMPANY_TENANT_ID gerekli.");
  }
  if (data.MEDITECH_PORTAL_URL) {
    const url = new URL(data.MEDITECH_PORTAL_URL);
    if ((url.protocol !== "https:" && !(data.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost","127.0.0.1"].includes(url.hostname))) ||
        url.username || url.password || url.search || url.hash) throw new Error("MEDITECH_PORTAL_URL geçersiz.");
  }
  if (data.ERP_AUTH_ENABLED) {
    if (!data.ERP_API_URL || !data.ERP_SSO_SECRET || data.ERP_SSO_SECRET.length < 32 || data.ERP_SSO_SECRET.length > 512 || /\s/.test(data.ERP_SSO_SECRET) || /development-only|change.?me|example|placeholder/i.test(data.ERP_SSO_SECRET)) {
      throw new Error("Geçersiz ortam ayarı: ERP_AUTH_ENABLED için ERP_API_URL ve geçerli ERP_SSO_SECRET gerekli.");
    }
  }
  if (data.ERP_AUTH_ENABLED || data.ERP_COMPANY_LOOKUP_ENABLED) {
    const endpoint = new URL(data.ERP_API_URL!);
    if (!new Set(["http:", "https:"]).has(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || (data.NODE_ENV === "production" && endpoint.protocol !== "https:")) {
      throw new Error("Geçersiz ortam ayarı: ERP_API_URL güvenli olmalı; production HTTPS gerektirir.");
    }
  }
  if (data.DMS_AI_CLASSIFICATION_ENABLED || (data.NODE_ENV === "production" && data.DMS_CONTRACT_REVIEW_ENABLED)) {
    if (!data.OPENAI_API_KEY || data.OPENAI_API_KEY.length > 1024 || /\s/.test(data.OPENAI_API_KEY)) {
      throw new Error("Geçersiz ortam ayarı: etkin OpenAI özelliği için geçerli sunucu OPENAI_API_KEY gerekli.");
    }
  }
  if (data.DMS_GMAIL_INTAKE_ENABLED) {
    for (const key of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN", "GMAIL_LABEL_ID", "GMAIL_MAILBOX", "GMAIL_INTAKE_SPACE_ID"] as const) {
      if (!data[key]) throw new Error(`Geçersiz ortam ayarı: DMS_GMAIL_INTAKE_ENABLED için ${key} gerekli.`);
    }
    if (!z.email().safeParse(data.GMAIL_MAILBOX).success) throw new Error("Geçersiz ortam ayarı: GMAIL_MAILBOX geçerli bir e-posta adresi olmalı.");
  }

  if (parsed.data.NODE_ENV === "production") {
    if (parsed.data.DMS_MAX_DOCUMENT_BYTES > 20 * 1024 ** 2) {
      throw new Error("Geçersiz ortam ayarı: production DMS_MAX_DOCUMENT_BYTES en fazla 20 MiB olabilir; daha büyük dosyalar resumable upload gerektirir.");
    }
    parsed.data.DMS_SERVER_PROCESSING_ENABLED = true;
    if (parsed.data.DMS_MALWARE_SCANNER_MODE === "development") {
      throw new Error("Geçersiz ortam ayarı: DMS_MALWARE_SCANNER_MODE production ortamında development olamaz.");
    }
    // Üretimde giriş ipucu asla servis edilmez; yanlışlıkla tanımlanmış değerler burada düşürülür.
    parsed.data.DEV_LOGIN_HINT_USERNAME = undefined;
    parsed.data.DEV_LOGIN_HINT_PASSWORD = undefined;
    parsed.data.DEV_LOGIN_HINT_USERS = undefined;
  }

  return parsed.data;
}

export type DevLoginUser = { username: string; password: string };

/** Giriş ekranında gösterilecek yerel test yöneticisi ve departman test kullanıcıları; üretimde veya eksik tanımda null. */
export function devLoginHint(config: AppConfig): { username: string; password: string; users: DevLoginUser[] } | null {
  if (config.NODE_ENV === "production" || !config.DEV_LOGIN_HINT_USERNAME || !config.DEV_LOGIN_HINT_PASSWORD) return null;
  return { username: config.DEV_LOGIN_HINT_USERNAME, password: config.DEV_LOGIN_HINT_PASSWORD, users: parseDevLoginUsers(config.DEV_LOGIN_HINT_USERS) };
}

/** DEV_LOGIN_HINT_USERS JSON metnini güvenle çözer; bozuk veya eksik değer boş liste sayılır. */
function parseDevLoginUsers(raw: string | undefined): DevLoginUser[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is DevLoginUser => typeof entry === "object" && entry !== null && typeof (entry as DevLoginUser).username === "string" && typeof (entry as DevLoginUser).password === "string")
      .map((entry) => ({ username: entry.username, password: entry.password }));
  } catch {
    return [];
  }
}
