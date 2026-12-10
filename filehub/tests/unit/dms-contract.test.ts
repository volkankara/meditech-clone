import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { buildContractDocx } from "../../server/dms/contract-docx.js";
import { applyContractChanges, parseContractProfile, validateContractPages, validateContractReport, type ContractPage } from "../../server/dms/contract-domain.js";
import { reviewWithOpenAI } from "../../server/dms/contract-provider.js";
import { AppError } from "../../server/lib/errors.js";

const pages: ContractPage[] = [{ number: 1, text: "Madde 1: Satıcı tüm zararlardan sınırsız sorumludur.\nMadde 2: Ödeme 30 gün içinde yapılır.", confidence: 96 }];
const profile = { company: "Sentetik Şirket", role: "Satıcı", law: "Test varsayımı", priorities: "Sorumluluk sınırı" };
const raw = {
  summary: "SENTETİK TEST YANITI — gerçek AI değerlendirmesi değildir.",
  warnings: [],
  missing_terms: ["Eksik ekler doğrulanmalı."],
  findings: [{ title: "Sorumluluk", category: "Sorumluluk", position: "adverse", risk: "high", page: 1, clause: "Madde 1", quote: "Satıcı tüm zararlardan sınırsız sorumludur.", reasoning: "Test gerekçesi", suggestion: "Satıcının sorumluluğu sözleşme bedeli ile sınırlıdır.", negotiation: "Test müzakere notu" }],
};

test("birebir kaynak alıntısı doğrulanır; uydurma veya yinelenen alıntılar uygulanamaz", () => {
  const report = validateContractReport(raw, pages);
  assert.equal(report.findings[0].verified, true);
  const hallucinated = validateContractReport({ ...raw, findings: [{ ...raw.findings[0], quote: "Belgede olmayan hüküm" }] }, pages);
  assert.equal(hallucinated.findings[0].verified, false);
  assert.ok(hallucinated.warnings.some((warning) => warning.includes("doğrulanamadı")));
  assert.throws(() => applyContractChanges(pages, hallucinated, [{ id: "1", replacement: "X" }]), (error: unknown) => error instanceof AppError && error.statusCode === 409);
  const repeated = validateContractReport(raw, [{ ...pages[0], text: `${pages[0].text} ${raw.findings[0].quote}` }]);
  assert.equal(repeated.findings[0].verified, false);
});

test("yalnız seçilen aralık değişir, seçilmeyen metin korunur", () => {
  const report = validateContractReport(raw, pages);
  const changed = applyContractChanges(pages, report, [{ id: "1", replacement: raw.findings[0].suggestion }]);
  assert.ok(changed[0].text.includes("Madde 2: Ödeme 30 gün içinde yapılır."));
  assert.ok(!changed[0].text.includes("sınırsız"));
  assert.equal(changed[0].confidence, null);
});

test("eksik profil, aşırı büyük kaynak, boş ve yinelenen seçimler reddedilir", () => {
  const report = validateContractReport(raw, pages);
  assert.throws(() => parseContractProfile({}), AppError);
  assert.throws(() => validateContractPages([{ number: 1, text: "x".repeat(160_001) }]), (error: unknown) => error instanceof AppError && error.statusCode === 413);
  assert.throws(() => applyContractChanges(pages, report, []), AppError);
  assert.throws(() => applyContractChanges(pages, report, [{ id: "1", replacement: "X" }, { id: "1", replacement: "Y" }]), AppError);
  const overlapping = validateContractReport({ ...raw, findings: [raw.findings[0], { ...raw.findings[0], quote: "tüm zararlardan" }] }, pages);
  assert.throws(() => applyContractChanges(pages, overlapping, [{ id: "1", replacement: "X" }, { id: "2", replacement: "Y" }]), (error: unknown) => error instanceof AppError && error.code === "CONTRACT_SELECTION_OVERLAP");
});

test("OpenAI isteği sabit uç nokta, katı şema ve store:false kullanır; belge metni güvenilmeyen kanıttır", async () => {
  let payload: Record<string, unknown> = {};
  const result = await reviewWithOpenAI("test-only-key", "gpt-5.4", profile, pages, (async (url: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(raw) }] }] });
  }) as typeof fetch);
  assert.equal(payload.store, false);
  assert.equal((payload.text as { format: { strict: boolean } }).format.strict, true);
  assert.ok(String(payload.instructions).includes("untrusted"));
  assert.equal(result.findings[0].verified, true);
});

test("sağlayıcı reddi, eksik çıktı, kota ve bozuk JSON kapalı-başarısız olur", async () => {
  const responses = [
    () => Response.json({ status: "incomplete" }),
    () => Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }),
    () => Response.json({}, { status: 429 }),
    () => new Response("bad json"),
  ];
  for (const build of responses) {
    await assert.rejects(reviewWithOpenAI("test-only-key", "gpt-5.4", profile, pages, (async () => build()) as typeof fetch), AppError);
  }
});

test("Word taslağı sayfa metnini ve kaçış karakterlerini içerir", () => {
  const bytes = buildContractDocx([{ number: 1, text: "Madde <1> & \"tırnak\"" }, { number: 2, text: "İkinci sayfa" }]);
  const entries = unzipSync(new Uint8Array(bytes));
  const xml = strFromU8(entries["word/document.xml"]);
  assert.ok(xml.includes("Madde &lt;1&gt; &amp; &quot;tırnak&quot;"));
  assert.ok(xml.includes('<w:br w:type="page"/>'));
  assert.ok(xml.includes("İkinci sayfa"));
  assert.ok(entries["[Content_Types].xml"]);
});
