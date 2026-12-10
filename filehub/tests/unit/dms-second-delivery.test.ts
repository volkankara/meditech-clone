import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { loadConfig } from "../../server/config.js";
import { parseDocumentMetadata, metadataAuditDiff } from "../../server/dms/domain.js";
import { savedViewFilters } from "../../server/routes/document-views.js";
import { normalizeCompany, erpCompanyRequest } from "../../server/services/erp-companies.js";
import { renderTemplate, templateBindingsSchema } from "../../server/dms/templates.js";
import { templateDocx } from "../fixtures/template-docx.js";
import { unzipSync, strFromU8 } from "fflate";

const env: NodeJS.ProcessEnv = { NODE_ENV: "test", DATABASE_URL: "postgresql://local/test", NEXTCLOUD_URL: "http://localhost:8080", NEXTCLOUD_SERVICE_USER: "fixture", NEXTCLOUD_SERVICE_PASSWORD: "fixture", PUBLIC_APP_URL: "http://localhost:3002" };
const tenantId = randomUUID();
test("ERP directory is opt-in, tenant-pinned and uses a safe endpoint", () => {
  assert.equal(loadConfig(env).ERP_COMPANY_LOOKUP_ENABLED, false);
  for (const extra of [{}, { ERP_COMPANY_READ_TOKEN: "fixture" }, { ERP_COMPANY_READ_TOKEN: "fixture", ERP_COMPANY_TENANT_ID: tenantId, ERP_API_URL: "https://user:password@erp.test/api" }]) assert.throws(() => loadConfig({ ...env, ERP_COMPANY_LOOKUP_ENABLED: "true", ...extra }));
});
test("company, customer and supplier contracts produce bounded snapshots and reject a foreign tenant", () => {
  const id = randomUUID(), now = new Date("2026-11-13T12:00:00Z");
  const company = normalizeCompany("COMPANY", { id, tenantId, name: "Ray A.Ş.", taxNumber: "1234", address: "Ankara" }, tenantId, now);
  assert.equal(company.capturedAt, now.toISOString()); assert.equal(company.taxNumber, "1234");
  assert.equal(normalizeCompany("CUSTOMER", { id, companyName: "Müşteri", taxId: "222", addresses: [{ addressLine1: "İzmir" }] }, tenantId).address, "İzmir");
  assert.equal(normalizeCompany("SUPPLIER", { id, companyName: "Tedarikçi", addressLine1: "Cadde", city: "Bursa" }, tenantId).address, "Cadde, Bursa");
  assert.throws(() => normalizeCompany("COMPANY", { id, tenantId: randomUUID(), name: "Other" }, tenantId));
  const before = parseDocumentMetadata({ title: "Test", type: "Diğer", company: company.name, companySnapshot: company });
  const after = { ...before, companySnapshot: { ...company, taxNumber: "999" } };
  assert.equal(metadataAuditDiff(before, after).companySnapshot?.previous, "[REDACTED]");
});
test("ERP requests reject redirects, malformed and oversized responses without exposing server credentials", async () => {
  const config = loadConfig({ ...env, ERP_COMPANY_LOOKUP_ENABLED: "true", ERP_COMPANY_READ_TOKEN: "read-token", ERP_COMPANY_TENANT_ID: tenantId, ERP_API_URL: "http://localhost:9999/api" });
  let called = false;
  const fetcher: typeof fetch = async (url, options) => { called = true; assert.equal(String(url), "http://localhost:9999/api/iam/me"); assert.equal(options?.redirect, "error"); assert.equal((options?.headers as Record<string, string>).authorization, "Bearer read-token"); return new Response(JSON.stringify({ success: true, data: { tenantId } })); };
  assert.deepEqual(await erpCompanyRequest(config, "iam/me", fetcher), { tenantId }); assert.ok(called);
  for (const response of [new Response("error", { status: 500 }), new Response("{}"), new Response("x".repeat(513 * 1024))]) await assert.rejects(erpCompanyRequest(config, "iam/me", async () => response));
});
test("virtual folder validation retains date and typed-filter constraints and rejects saved pagination", () => {
  for (const input of [{ page: 2 }, { after: "opaque" }, { dateFrom: "2026-03-01", dateTo: "2026-02-01" }, { metadata: { code: "x" } }, { assigneeId: randomUUID() }]) assert.equal(savedViewFilters.safeParse(input).success, false);
  assert.deepEqual(savedViewFilters.parse({ dateFrom: "2026-02-01", dateTo: "2026-02-28", company: "Ray" }), { company: "Ray", dateFrom: "2026-02-01", dateTo: "2026-02-28" });
});
test("Word templates safely fill ERP tax/address fields from the saved snapshot", () => {
  const companySnapshot = normalizeCompany("COMPANY", { id: randomUUID(), name: "Ray", taxNumber: "123 & 456", address: "<Ankara>" }, tenantId);
  const rendered = renderTemplate(templateDocx(), { firma: "companySnapshot.taxNumber", konu: "companySnapshot.address", numara: "number" }, parseDocumentMetadata({ title: "Test", type: "Diğer", companySnapshot }));
  const xml = strFromU8(unzipSync(rendered)["word/document.xml"]);
  assert.ok(xml.includes("123 &amp; 456")); assert.ok(xml.includes("&lt;Ankara&gt;"));
  assert.equal(templateBindingsSchema.safeParse({ field: "companySnapshot.constructor" }).success, false);
});
