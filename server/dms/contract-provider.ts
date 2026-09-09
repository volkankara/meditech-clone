import { AppError } from "../lib/errors.js";
import { contractInstructions, contractSchema, validateContractReport, type ContractPage, type ContractProfile, type ContractReport } from "./contract-domain.js";

const providerMessages: Record<number, string> = {
  400: "Model bu inceleme isteğini kabul etmedi. Model yapılandırmasını kontrol edin.",
  401: "OpenAI API anahtarı geçersiz.",
  403: "Bu anahtarın modele erişim izni yok.",
  404: "Model bulunamadı veya bu hesapta kullanılamıyor.",
  429: "OpenAI kullanım kotası veya istek sınırı aşıldı.",
};

type ProviderContent = { type?: string; text?: string };
type ProviderOutput = { type?: string; content?: ProviderContent[] };

/**
 * OpenAI Responses API ile sabit uç nokta, katı JSON şeması ve store:false kullanılır. Belge metni
 * güvenilmeyen kanıt olarak modele iletilir; yanıt kaynakla doğrulanmadan kabul edilmez.
 */
export async function reviewWithOpenAI(
  apiKey: string,
  model: string,
  profile: ContractProfile,
  pages: ContractPage[],
  fetcher: typeof fetch = fetch,
): Promise<ContractReport> {
  let response: Response;
  try {
    response = await fetcher("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(180_000),
      body: JSON.stringify({
        model,
        store: false,
        instructions: contractInstructions,
        input: JSON.stringify({
          review_profile: profile,
          source_pages: pages.map((page) => ({ page: page.number, text: page.text, ocr_confidence: page.confidence ?? null })),
        }),
        text: { format: { type: "json_schema", name: "contract_review", strict: true, schema: contractSchema } },
        max_output_tokens: 16_000,
      }),
    });
  } catch {
    throw new AppError(502, "CONTRACT_PROVIDER_UNREACHABLE", "Yapay zekâ bağlantısı kesildi veya zaman aşımına uğradı. Sonuç alınmadı; yeniden deneme ek kullanım oluşturabilir.");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new AppError(502, "CONTRACT_PROVIDER_ERROR", providerMessages[response.status] ?? "Yapay zekâ sağlayıcısı isteği tamamlayamadı.", { status: response.status });
  }
  const raw = await response.text();
  if (raw.length > 2_000_000) throw new AppError(502, "CONTRACT_RESPONSE_TOO_LARGE", "Yapay zekâ yanıtı boyut sınırını aştı.");
  let result: { status?: string; output?: ProviderOutput[] };
  try {
    result = JSON.parse(raw) as { status?: string; output?: ProviderOutput[] };
  } catch {
    throw new AppError(502, "CONTRACT_RESPONSE_UNREADABLE", "Yapay zekâ yanıtı okunamadı.");
  }
  if (result.status !== "completed") throw new AppError(502, "CONTRACT_RESPONSE_INCOMPLETE", "Yapay zekâ yanıtı tamamlanmadı. Eksik değerlendirme kaydedilmedi.");
  const content = (result.output ?? []).filter((item) => item.type === "message").flatMap((item) => item.content ?? []);
  if (content.some((item) => item.type === "refusal")) throw new AppError(422, "CONTRACT_REFUSED", "Yapay zekâ bu belge için inceleme üretemedi.");
  const text = content.filter((item) => item.type === "output_text").map((item) => item.text ?? "").join("");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AppError(502, "CONTRACT_RESPONSE_UNREADABLE", "Yapay zekâ değerlendirmesi okunamadı.");
  }
  return validateContractReport(parsed, pages);
}
