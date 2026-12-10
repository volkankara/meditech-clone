import { normalizeSearchText, type DocumentType } from "./domain.js";

export type Classification = { type: DocumentType; confidence: number; reason: string };

const definitions: Array<[DocumentType, string[]]> = [
  ["Fatura", ["fatura no", "fatura numarasi", "invoice", "kdv", "vergi numarasi", "odenecek tutar"]],
  ["Sözleşme", ["sozlesme", "contract", "agreement", "taraflar", "fesih", "cezai sart"]],
  ["Kalite sertifikası", ["sertifika", "certificate", "iso 9001", "uygunluk", "test sonucu", "en 10204"]],
  ["Personel belgesi", ["bordro", "personel", "is sozlesmesi", "ozluk", "sgk", "maas"]],
  ["Satın alma talebi", ["satin alma talebi", "purchase order", "siparis formu", "tedarikci", "teklif no", "birim fiyat"]],
  ["Teknik çizim", ["teknik cizim", "drawing", "olcek", "tolerans", "revizyon no", "olculendirme"]],
  ["Prosedür", ["prosedur", "procedure", "amac ve kapsam", "uygulama adimlari"]],
];

/**
 * Belge kabul sınıflandırması: açıklanabilir anahtar kelime kuralları. Puan istatistiksel doğruluk değildir;
 * yalnız kural eşleşme sayısını yansıtır ve otomatik yönlendirme eşiği için kullanılır.
 */
export function classifyDocument(text: string): Classification {
  const value = normalizeSearchText(text);
  const scores = definitions
    .map(([type, terms]) => ({ type, hits: terms.filter((term) => value.includes(term)) }))
    .sort((left, right) => right.hits.length - left.hits.length);
  const best = scores[0];
  const next = scores[1];
  if (best.hits.length < 2) {
    return { type: "Diğer", confidence: 0, reason: "Belge türünü belirlemek için yeterli belirti yok; kullanıcı kontrolü gerekli." };
  }
  if (best.hits.length === next.hits.length) {
    return { type: best.type, confidence: 55, reason: `Birden fazla tür belirtisi var: ${best.type}, ${next.type}. Kullanıcı kontrolü gerekli.` };
  }
  return {
    type: best.type,
    confidence: best.hits.length >= 3 ? 95 : 85,
    reason: `Kural eşleşmeleri: ${best.hits.join(", ")}. Bu puan istatistiksel doğruluk garantisi değildir.`,
  };
}
