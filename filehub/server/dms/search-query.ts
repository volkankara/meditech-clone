import { createHash } from "node:crypto";
import { z } from "zod";
import { confidentialityLevels, documentStatuses } from "../access/catalog.js";
import { AppError } from "../lib/errors.js";
import { normalizeSearchText } from "./domain.js";

const isoDate = z.iso.date();
const text = z.string().trim().max(250).optional();
const values = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,59}$/), z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.array(z.string().max(120)).max(100)])).refine((value) => Object.keys(value).length <= 30);
export const documentListQuery = z.object({
  space: z.string().uuid().optional(),
  status: z.string().max(200).optional().refine((value) => !value || value.split(",").every((entry) => (documentStatuses as readonly string[]).includes(entry.trim()))),
  queue: z.enum(["pending", "mine"]).optional(), type: z.string().trim().max(80).optional(), q: z.string().max(200).optional(),
  owner: text, department: text, project: text, company: text, tags: text,
  confidentiality: z.enum(confidentialityLevels).optional(),
  dateFrom: isoDate.optional(), dateTo: isoDate.optional(), expiryFrom: isoDate.optional(), expiryTo: isoDate.optional(),
  typeSchema: z.string().uuid().optional(),
  metadata: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    if (value.length > 10_000) return null;
    try { return JSON.parse(value); } catch { return null; }
  }, values.optional()),
  after: z.string().max(2048).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1),
}).strict().superRefine((query, ctx) => {
  for (const [from, to] of [["dateFrom", "dateTo"], ["expiryFrom", "expiryTo"]] as const) {
    if (query[from] && query[to] && query[from] > query[to]) ctx.addIssue({ code: "custom", path: [from], message: "Başlangıç tarihi bitiş tarihinden sonra olamaz." });
  }
  if (query.metadata && Object.keys(query.metadata).length && !query.typeSchema) ctx.addIssue({ code: "custom", path: ["typeSchema"], message: "Dinamik alan filtresi için alan şeması seçilmelidir." });
});
export type DocumentListQuery = z.infer<typeof documentListQuery>;

/** Escape LIKE wildcards: a literal percent/underscore/backslash is not a query language. */
export function searchPattern(value: string) { return `%${normalizeSearchText(value).replace(/[\\%_]/g, "\\$&")}%`; }
export function searchFingerprint(userId: string, query: DocumentListQuery) {
  const { page: _page, after: _after, metadata, ...filters } = query;
  void _page; void _after;
  return createHash("sha256").update(JSON.stringify({ userId, filters, metadata: metadata ? Object.fromEntries(Object.entries(metadata).sort(([a], [b]) => a.localeCompare(b))) : undefined })).digest("hex");
}
const cursorShape = z.object({ v: z.literal(1), id: z.string().uuid(), at: z.iso.datetime({ offset: true }), fingerprint: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export function documentCursor(id: string, at: Date, fingerprint: string) { return Buffer.from(JSON.stringify({ v: 1, id, at: at.toISOString(), fingerprint })).toString("base64url"); }
export function parseDocumentCursor(value: string, fingerprint: string) {
  try {
    if (!/^[a-zA-Z0-9_-]+$/.test(value) || value.length > 2048) throw new Error();
    const cursor = cursorShape.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
    if (cursor.fingerprint !== fingerprint) throw new Error();
    return { ...cursor, at: new Date(cursor.at).toISOString() };
  } catch { throw new AppError(400, "DOCUMENT_CURSOR_INVALID", "Sayfalama anahtarı bu kullanıcı veya filtrelerle eşleşmiyor. İlk sayfadan başlayın."); }
}
