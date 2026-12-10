import { AppError } from "../lib/errors.js";

export type GmailConfig = {
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  labelId?: string;
  mailbox?: string;
  intakeSpaceId?: string;
};

export type GmailAttachment = {
  messageId: string;
  partId: string;
  filename: string;
  data: Uint8Array;
  subject: string;
  from: string;
};

export type GmailImportPage = { attachments: GmailAttachment[]; cursor: string; skipped: string[] };

type GmailHeader = { name?: string; value?: string };
type GmailPart = { partId?: string; filename?: string; body?: { attachmentId?: string; size?: number; data?: string }; parts?: GmailPart[] };
type GmailMessage = { payload?: GmailPart & { headers?: GmailHeader[] } };

const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_BATCH_BYTES = 40 * 1024 * 1024;
const MAX_ATTACHMENTS = 20;

export function gmailConfigured(config: GmailConfig): boolean {
  return Boolean(config.clientId && config.clientSecret && config.refreshToken && config.labelId && config.mailbox && config.intakeSpaceId);
}

/**
 * Belge kabul etiketindeki e-posta eklerini sayfalı olarak okur. Yalnız gmail.readonly kapsamı kullanılır;
 * ileti gönderilmez, değiştirilmez veya silinmez. Posta kutusu yapılandırılan adresle eşleşmelidir.
 */
export async function fetchGmailAttachments(config: GmailConfig, cursor = "", fetcher: typeof fetch = fetch): Promise<GmailImportPage> {
  if (!gmailConfigured(config)) {
    throw new AppError(503, "GMAIL_NOT_CONFIGURED", "Gmail bağlantısı yapılandırılmadı. Google OAuth bilgileri ve belge kabul etiketi gerekli.");
  }
  const tokenResponse = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: config.clientId!, client_secret: config.clientSecret!, refresh_token: config.refreshToken!, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!tokenResponse.ok) throw new AppError(502, "GMAIL_AUTH_FAILED", "Gmail yetkilendirmesi yenilenemedi. Google bağlantısını kontrol edin.");
  const token = await tokenResponse.json() as { access_token?: unknown };
  if (typeof token.access_token !== "string") throw new AppError(502, "GMAIL_TOKEN_INVALID", "Gmail oturumu alınamadı.");
  const accessToken = token.access_token;

  const get = async <T,>(path: string): Promise<T> => {
    const response = await fetcher(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new AppError(502, "GMAIL_READ_FAILED", "Gmail okunamadı. Etiket, erişim ve kota ayarlarını kontrol edin.");
    return await response.json() as T;
  };

  const profile = await get<{ emailAddress?: string }>("profile");
  if (profile.emailAddress?.toLowerCase() !== config.mailbox!.toLowerCase()) {
    throw new AppError(403, "GMAIL_MAILBOX_MISMATCH", "Gmail oturumu yapılandırılmış belge posta kutusuyla eşleşmiyor.");
  }
  const query = new URLSearchParams({ labelIds: config.labelId!, q: "has:attachment", maxResults: "5" });
  if (cursor) query.set("pageToken", cursor);
  const list = await get<{ messages?: Array<{ id: string }>; nextPageToken?: string }>(`messages?${query}`);
  const attachments: GmailAttachment[] = [];
  const skipped: string[] = [];
  let total = 0;
  const walk = (part: GmailPart): GmailPart[] => [part, ...(part.parts ?? []).flatMap(walk)];

  for (const item of list.messages ?? []) {
    const message = await get<GmailMessage>(`messages/${encodeURIComponent(item.id)}?format=full`);
    const headers = message.payload?.headers ?? [];
    const subject = String(headers.find((header) => header.name?.toLowerCase() === "subject")?.value ?? "").slice(0, 250);
    const from = String(headers.find((header) => header.name?.toLowerCase() === "from")?.value ?? "").slice(0, 250);
    for (const part of walk(message.payload ?? {})) {
      if (!part.filename) continue;
      if (!/\.(pdf|docx|txt|csv|png|jpe?g|webp)$/i.test(part.filename) || (part.body?.size ?? 0) > MAX_ATTACHMENT_BYTES) {
        skipped.push(`${part.filename}: desteklenmeyen biçim veya 20 MB sınırı.`);
        continue;
      }
      if (attachments.length >= MAX_ATTACHMENTS || total + (part.body?.size ?? 0) > MAX_BATCH_BYTES) {
        throw new AppError(413, "GMAIL_BATCH_TOO_LARGE", "Bu posta grubundaki ekler işlem sınırını aşıyor. Belge kabul etiketini daha küçük gruplar için kullanın.");
      }
      const body = part.body?.attachmentId
        ? await get<{ data?: string }>(`messages/${encodeURIComponent(item.id)}/attachments/${encodeURIComponent(part.body.attachmentId)}`)
        : part.body;
      if (typeof body?.data !== "string") continue;
      const data = new Uint8Array(Buffer.from(body.data, "base64url"));
      total += data.length;
      if (data.length > MAX_ATTACHMENT_BYTES || total > MAX_BATCH_BYTES) throw new AppError(413, "GMAIL_ATTACHMENT_TOO_LARGE", "E-posta eklerinin boyut sınırı aşıldı.");
      attachments.push({ messageId: item.id, partId: String(part.partId ?? part.body?.attachmentId ?? part.filename), filename: part.filename, data, subject, from });
    }
  }
  return { attachments, cursor: list.nextPageToken ?? "", skipped };
}
