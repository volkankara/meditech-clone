import assert from "node:assert/strict";
import test from "node:test";
import { classificationTextLimit, classifyIntakeText, classifyWithOpenAI, validateClassification } from "../../server/dms/ai-classification.js";
import { documentTypes } from "../../server/dms/domain.js";
import { AppError } from "../../server/lib/errors.js";

const departments = ["Hukuk", "Finans", "İnsan Kaynakları"];
const aiAnswer = { type: "Fatura", department: "finans", confidence: 93, reason: "Fatura numarası, KDV tutarı ve ödeme vadesi geçiyor." };

function fetcherReturning(build: () => Response, capture?: (payload: Record<string, unknown>) => void): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    capture?.(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return build();
  }) as typeof fetch;
}

test("OpenAI sınıflandırma isteği sabit uç nokta, katı şema, store:false ve sınırlı metin kullanır; departman adı büyük/küçük harf duyarsız eşleşir", async () => {
  let payload: Record<string, unknown> = {};
  let url = "";
  const longText = "x".repeat(classificationTextLimit + 500);
  const result = await classifyWithOpenAI("test-only-key", "gpt-5.4", { text: longText, filename: "fatura.pdf", departments }, (async (target: string | URL | Request, init?: RequestInit) => {
    url = String(target);
    payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(aiAnswer) }] }] });
  }) as typeof fetch);
  assert.equal(url, "https://api.openai.com/v1/responses");
  assert.equal(payload.store, false);
  const format = (payload.text as { format: { strict: boolean; schema: { properties: { type: { enum: string[] }; department: { enum: string[] } } } } }).format;
  assert.equal(format.strict, true);
  assert.deepEqual(format.schema.properties.type.enum, [...documentTypes]);
  assert.deepEqual(format.schema.properties.department.enum, ["", ...departments]);
  assert.ok(String(payload.instructions).includes("untrusted"));
  const input = JSON.parse(String(payload.input)) as { document_text: string; filename: string };
  assert.equal(input.filename, "fatura.pdf");
  assert.ok(input.document_text.length < longText.length && input.document_text.endsWith("[... metin kısaltıldı ...]"), "Metin sınırın üstünde kısaltılır.");
  assert.equal(result.classifier, "ai");
  assert.equal(result.type, "Fatura");
  assert.equal(result.department, "Finans");
  assert.equal(result.confidence, 93);
  assert.ok(result.reason.startsWith("Yapay zekâ: Fatura numarası"));
});

test("model yanıtı doğrulanır: listede olmayan tür Diğer, bilinmeyen departman null, puan 0-100 aralığına çekilir", () => {
  const validated = validateClassification({ type: "Bilinmeyen", department: "Pazarlama", confidence: 250, reason: "  çok   boşluk  " }, documentTypes, departments);
  assert.equal(validated.type, "Diğer");
  assert.equal(validated.department, null);
  assert.equal(validated.confidence, 100);
  assert.equal(validated.reason, "Yapay zekâ: çok boşluk");
  const empty = validateClassification("metin değil", documentTypes, departments);
  assert.equal(empty.confidence, 0);
  assert.equal(empty.reason, "Yapay zekâ: gerekçe verilmedi");
});

test("sağlayıcı reddi, eksik çıktı, kota ve bozuk JSON AppError ile kapalı-başarısız olur", async () => {
  const responses = [
    () => Response.json({ status: "incomplete" }),
    () => Response.json({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }),
    () => Response.json({}, { status: 429 }),
    () => new Response("bad json"),
  ];
  for (const build of responses) {
    await assert.rejects(classifyWithOpenAI("test-only-key", "gpt-5.4", { text: "Fatura", filename: "a.pdf", departments }, fetcherReturning(build)), AppError);
  }
});

test("ayar kapalı veya anahtar yoksa model çağrılmaz; sağlayıcı hatasında kural tabanlı sonuç ve açıklama döner", async () => {
  let calls = 0;
  const counting = fetcherReturning(() => {
    calls += 1;
    return Response.json({}, { status: 500 });
  });
  const text = "Fatura no:12 KDV vergi numarası ödenecek tutar";
  const disabled = await classifyIntakeText(text, { filename: "a.pdf", departments }, { enabled: false, apiKey: "k", model: "m", fetcher: counting });
  const noKey = await classifyIntakeText(text, { filename: "a.pdf", departments }, { enabled: true, model: "m", fetcher: counting });
  assert.equal(calls, 0);
  assert.equal(disabled.classifier, "rules");
  assert.equal(noKey.type, "Fatura");
  assert.equal(noKey.department, null);
  const logged: string[] = [];
  const failed = await classifyIntakeText(text, { filename: "a.pdf", departments }, { enabled: true, apiKey: "k", model: "m", fetcher: counting, log: (message) => logged.push(message) });
  assert.equal(calls, 1);
  assert.equal(failed.classifier, "rules");
  assert.equal(failed.type, "Fatura");
  assert.ok(failed.reason.startsWith("Yapay zekâ kullanılamadı ("));
  assert.equal(logged.length, 1);
});
