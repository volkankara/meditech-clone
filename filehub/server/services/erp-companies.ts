import type { AppConfig } from "../config.js";
import { companySnapshotSchema, type CompanySnapshot } from "../dms/company-snapshot.js";
import type { DocumentMetadata } from "../dms/domain.js";
import { AppError, forbidden } from "../lib/errors.js";
import { prisma } from "../lib/prisma.js";

const paths = { COMPANY: "projects/companies", CUSTOMER: "sales/customers", SUPPLIER: "purchasing/suppliers" } as const;
const unavailable = () => new AppError(503, "ERP_COMPANY_UNAVAILABLE", "ERP firma dizinine ulaşılamadı. Bilgileri elle girebilir veya yeniden deneyebilirsiniz.");
type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue { return value && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : {}; }
function text(value: unknown, max: number) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }

/** Bounded, read-only requests. Redirects cannot forward the server credential to another origin. */
export async function erpCompanyRequest(config: AppConfig, path: string, fetcher: typeof fetch = fetch): Promise<unknown> {
  if (!config.ERP_COMPANY_LOOKUP_ENABLED || !config.ERP_API_URL || !config.ERP_COMPANY_READ_TOKEN) throw unavailable();
  try {
    const response = await fetcher(new URL(path, `${config.ERP_API_URL.replace(/\/$/, "")}/`), {
      headers: { authorization: `Bearer ${config.ERP_COMPANY_READ_TOKEN}` }, redirect: "error", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) { await response.body?.cancel(); throw unavailable(); }
    const reader = response.body?.getReader();
    if (!reader) throw unavailable();
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 512 * 1024) throw unavailable(); chunks.push(part.value); }
      const body = record(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (body.success !== true) throw unavailable();
      return body.data;
    } finally { await reader.cancel().catch(() => undefined); }
  } catch { throw unavailable(); }
}

export async function authorizeCompanyLookup(config: AppConfig, userId: string) {
  if (!config.ERP_COMPANY_LOOKUP_ENABLED) throw new AppError(503, "ERP_COMPANY_DISABLED", "ERP firma bağlantısı yapılandırılmamış. Firma bilgilerini elle girebilirsiniz.");
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { role: true, erpTenantId: true } });
  if (user.erpTenantId !== config.ERP_COMPANY_TENANT_ID && user.role !== "SYSTEM_ADMIN") throw forbidden("ERP firma dizini için aynı kuruma bağlı ERP hesabı gerekli.");
  // Check the credential's tenant at the provider; do not trust unverified JWT claims or a client tenantId.
  const me = record(await erpCompanyRequest(config, "iam/me"));
  const providerTenant = me.tenantId ?? record(me.user).tenantId;
  if (providerTenant !== config.ERP_COMPANY_TENANT_ID || me.isActive === false) throw unavailable();
}

export function normalizeCompany(source: CompanySnapshot["source"], raw: unknown, tenantId: string, now = new Date()): CompanySnapshot {
  const row = record(raw);
  if (row.tenantId && row.tenantId !== tenantId) throw unavailable();
  const addresses = Array.isArray(row.addresses) ? row.addresses : [];
  const address = record(addresses.find((item) => record(item).isDefault === true) ?? addresses[0]);
  const result = companySnapshotSchema.safeParse({
    source, id: row.id, tenantId,
    name: text(row.name ?? row.companyName ?? `${text(row.firstName, 120)} ${text(row.lastName, 120)}`, 250),
    taxNumber: text(row.taxNumber ?? row.taxId, 80), taxOffice: text(row.taxOffice, 250),
    address: source === "SUPPLIER" ? [row.addressLine1, row.addressLine2, row.city, row.state, row.postalCode, row.country].map((v) => text(v, 250)).filter(Boolean).join(", ").slice(0, 2000)
      : text(row.address, 2000) || [address.addressLine1 ?? address.street, address.addressLine2, address.city, address.state, address.postalCode, address.country].map((v) => text(v, 250)).filter(Boolean).join(", ").slice(0, 2000),
    phone: text(row.phone, 100), email: text(row.email, 254), capturedAt: now.toISOString(),
  });
  if (!result.success) throw unavailable();
  return result.data;
}
export async function searchErpCompanies(config: AppConfig, source: CompanySnapshot["source"], query: string) {
  const params = new URLSearchParams({ search: query, limit: "20", pageSize: "20", offset: "0", page: "1" });
  const result = await erpCompanyRequest(config, `${paths[source]}?${params}`);
  const rows = Array.isArray(result) ? result : record(result).data ?? record(result).items;
  if (!Array.isArray(rows) || rows.length > 200) throw unavailable();
  return rows.slice(0, 20).map((row) => normalizeCompany(source, row, config.ERP_COMPANY_TENANT_ID!));
}
export async function resolveErpCompany(config: AppConfig, userId: string, selected: Pick<CompanySnapshot, "source" | "id">) {
  await authorizeCompanyLookup(config, userId);
  const company = normalizeCompany(selected.source, await erpCompanyRequest(config, `${paths[selected.source]}/${selected.id}`), config.ERP_COMPANY_TENANT_ID!);
  if (company.id !== selected.id) throw unavailable();
  return company;
}

export async function resolveErpCompanyMetadata(config: AppConfig, userId: string, metadata: DocumentMetadata, previous?: DocumentMetadata): Promise<DocumentMetadata> {
  const selected = metadata.companySnapshot;
  if (!selected) return metadata;
  // Existing snapshots survive provider outages, later master-data edits and credential rotation.
  if (previous?.companySnapshot && JSON.stringify(selected) === JSON.stringify(previous.companySnapshot) && metadata.company === previous.company) return metadata;
  const fresh = await resolveErpCompany(config, userId, selected);
  return { ...metadata, company: fresh.name, companySnapshot: fresh };
}
