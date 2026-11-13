import { classifyDocument } from "./classification.js";
import type { DocumentMetadata, DocumentType } from "./domain.js";

// Belge bilgisi önerisi: çıkarılan metin ve dosya adından açıklanabilir kurallarla başlık, tür, numara, proje,
// firma, tarihler, gizlilik, etiket ve kısa özet üretir. Sonuçlar öneridir; kullanıcı formda doğrular.
// Modül veritabanına, Nextcloud'a veya dış servise bağımlı değildir; birim testleri doğrudan çalıştırır.

export type SuggestedField = keyof DocumentMetadata;
export type MetadataSuggestions = {
  fields: Partial<DocumentMetadata>;
  reasons: Partial<Record<SuggestedField, string>>;
  typeConfidence: number;
  method: string;
};

/** Portal sahibinin kendi şirketi "firma / ilgili taraf" alanına önerilmez. */
const ownCompanyMarkers = ["buray"];

const limits = { titleLines: 15, titleLength: 110, valueLength: 120, notesLength: 240, tags: 6, filenameTags: 4 } as const;

// Türkçe harfleri uzunluğu koruyarak ASCII'ye indirger; böylece katlanmış metindeki eşleşme konumları
// özgün metinde de geçerli olur (değer, özgün büyük/küçük harfleriyle alınır).
const foldMap = new Map<string, string>([
  ["İ", "i"], ["I", "i"], ["ı", "i"], ["Ş", "s"], ["ş", "s"], ["Ğ", "g"], ["ğ", "g"], ["Ü", "u"], ["ü", "u"],
  ["Ö", "o"], ["ö", "o"], ["Ç", "c"], ["ç", "c"], ["Â", "a"], ["â", "a"], ["Î", "i"], ["î", "i"], ["Û", "u"], ["û", "u"],
]);

export function foldText(value: string): string {
  let result = "";
  for (const character of value) {
    const mapped = foldMap.get(character);
    if (mapped !== undefined) {
      result += mapped;
      continue;
    }
    const lower = character.toLowerCase();
    result += lower.length === character.length ? lower : character;
  }
  return result;
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function trimValue(value: string): string {
  return value.replace(/^[\s:–—.,;-]+/, "").replace(/[\s.,;:-]+$/, "").trim();
}

/** Şirket unvanlarında "A.Ş." / "Şti." gibi son nokta korunur. */
function trimCompany(value: string): string {
  return value.replace(/^[\s:–—.,;-]+/, "").replace(/[\s,;:-]+$/, "").trim();
}

/** "Etiket: değer" biçimindeki satırlar (Belge No, Tarih, Firma…) başlık ve özet adayı değildir. */
const keyValueLine = /^[^:\n]{1,40}:\s*\S/;

/** Dosya adını okunabilir başlığa çevirir: uzantı atılır, alt çizgi ve tireler boşluk olur. */
export function titleFromFilename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
  return collapse(base).replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 250) || "Belge";
}

const typeKeywordRules: Array<[DocumentType, RegExp]> = [
  ["Personel belgesi", /\b(?:is sozlesmesi|bordro|ozluk|personel)\b/],
  ["Kalite sertifikası", /\b(?:sertifika|certificate)/],
  ["Sözleşme", /\b(?:sozlesme|contract|agreement|protokol)/],
  ["Fatura", /\b(?:fatura|invoice|proforma)/],
  ["Satın alma talebi", /\b(?:satin alma|purchase order|siparis)/],
  ["Prosedür", /\b(?:prosedur|procedure|talimat)/],
  ["Teknik çizim", /\b(?:cizim|drawing)/],
  ["Yazışma", /\b(?:ilgi|konu)\s*:|\bsayin\b|\bsaygilar/],
];

function detectType(foldedText: string, foldedFilename: string): { type: DocumentType; confidence: number; reason: string } {
  const classification = classifyDocument(foldedText);
  if (classification.confidence >= 55) return classification;
  for (const [type, pattern] of typeKeywordRules) {
    if (pattern.test(foldedText)) return { type, confidence: 40, reason: `Metindeki "${pattern.source.match(/[a-z ]+/)?.[0].trim() ?? type}" belirtisinden önerildi. Kaynak belgeyle doğrulayın.` };
  }
  for (const [type, pattern] of typeKeywordRules) {
    if (type !== "Yazışma" && pattern.test(foldedFilename)) return { type, confidence: 30, reason: "Dosya adındaki belirtiden önerildi. Kaynak belgeyle doğrulayın." };
  }
  return { type: "Diğer", confidence: 0, reason: classification.reason };
}

const numberLabel = /(?:\b(belge|dokuman|document|doc|sozlesme|contract|fatura|invoice|sertifika|certificate|siparis|order|po|teklif|quotation|rapor|report|cizim|drawing|kayit|record|form|protokol|tutanak|referans|reference|ref)\s*(?:no|numarasi|nr|number|num|kodu|code|id)\b|\b(sayi|no|nr|ref)\b)\s*[.:#–—-]*\s*/g;
const numberValue = /^[A-Za-z0-9][\w/.-]{1,59}/;
const dateOnly = /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/;
const typeLabels: Partial<Record<DocumentType, string[]>> = {
  "Fatura": ["fatura", "invoice"],
  "Sözleşme": ["sozlesme", "contract", "protokol"],
  "Kalite sertifikası": ["sertifika", "certificate"],
  "Satın alma talebi": ["siparis", "order", "po", "teklif", "quotation"],
  "Teknik çizim": ["cizim", "drawing"],
  "Prosedür": ["dokuman", "document", "doc"],
};

function detectNumber(lines: string[], folded: string[], type: DocumentType): { value: string; reason: string } | null {
  let best: { value: string; reason: string; score: number } | null = null;
  for (const [index, line] of lines.entries()) {
    for (const match of folded[index].matchAll(numberLabel)) {
      const label = match[1] ?? match[2] ?? "";
      const raw = numberValue.exec(line.slice(match.index + match[0].length))?.[0] ?? "";
      const value = trimValue(raw);
      if (!/\d/.test(value) || value.length < 2 || dateOnly.test(value)) continue;
      const score = typeLabels[type]?.includes(label) ? 3 : ["belge", "dokuman", "document", "doc"].includes(label) ? 2 : 1;
      if (!best || score > best.score) best = { value, reason: `Metindeki "${line.slice(match.index, match.index + match[0].length).trim()}" etiketinden alındı.`, score };
    }
  }
  return best ? { value: best.value, reason: best.reason } : null;
}

const monthNames: Record<string, number> = {
  ocak: 1, subat: 2, mart: 3, nisan: 4, mayis: 5, haziran: 6, temmuz: 7, agustos: 8, eylul: 9, ekim: 10, kasim: 11, aralik: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};
const datePattern = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})\s+([a-z]{3,9})\.?\s+(\d{4})\b/g;
const expiryContext = /(?:gecerlilik|gecerli|son kullanma|bitis|sona er|expir|valid(?:ity|\s*(?:until|to|thru|through)))[^\n]{0,30}$/;
const expiryAfter = /^[^\n]{0,20}(?:tarihine kadar|kadar gecerli|e kadar)/;
const documentContext = /(?:tarih|date|dated|duzenlen|duzenleme|yayin|revizyon|imza|issued|onay)[^\n]{0,30}$/;
const relativeValidity = /\b(\d{1,2})\s*(yil|ay|gun)\b[^\n]{0,20}?\bgecerli/;

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

function addPeriod(iso: string, amount: number, unit: string): string {
  const date = new Date(`${iso}T00:00:00Z`);
  if (unit === "yil") date.setUTCFullYear(date.getUTCFullYear() + amount);
  else if (unit === "ay") date.setUTCMonth(date.getUTCMonth() + amount);
  else date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

type DateCandidate = { iso: string; year: number; kind: "expiry" | "document" | "plain" };

function findDates(folded: string): DateCandidate[] {
  const candidates: DateCandidate[] = [];
  for (const match of folded.matchAll(datePattern)) {
    let year = 0;
    let month = 0;
    let day = 0;
    if (match[1]) [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    else if (match[4]) [year, month, day] = [Number(match[4]), Number(match[5]), Number(match[6])];
    else {
      month = monthNames[match[8]] ?? 0;
      day = Number(match[7]);
      year = Number(match[9]);
    }
    if (year < 1990 || year > new Date().getUTCFullYear() + 25 || !month) continue;
    const iso = isoDate(year, month, day);
    if (!iso) continue;
    const before = folded.slice(Math.max(0, match.index - 60), match.index);
    const after = folded.slice(match.index + match[0].length, match.index + match[0].length + 40);
    const kind = expiryContext.test(before) || expiryAfter.test(after) ? "expiry" : documentContext.test(before) ? "document" : "plain";
    candidates.push({ iso, year, kind });
  }
  return candidates;
}

function detectDates(folded: string): { documentDate?: { value: string; reason: string }; expiry?: { value: string; reason: string } } {
  const candidates = findDates(folded);
  const currentYear = new Date().getUTCFullYear();
  const documentDate = candidates.find((item) => item.kind === "document" && item.year <= currentYear + 1)
    ?? candidates.find((item) => item.kind === "plain" && item.year <= currentYear + 1);
  const result: ReturnType<typeof detectDates> = {};
  if (documentDate) {
    result.documentDate = { value: documentDate.iso, reason: documentDate.kind === "document" ? "Metindeki tarih etiketinden alındı." : "Metindeki ilk tarih; belge tarihi olarak doğrulayın." };
  }
  const explicitExpiry = candidates.find((item) => item.kind === "expiry" && (!documentDate || item.iso > documentDate.iso));
  if (explicitExpiry) {
    result.expiry = { value: explicitExpiry.iso, reason: "Metindeki geçerlilik ifadesinden alındı." };
  } else if (documentDate) {
    const relative = relativeValidity.exec(folded);
    if (relative) result.expiry = { value: addPeriod(documentDate.iso, Number(relative[1]), relative[2]), reason: `Belge tarihine "${relative[1]} ${relative[2] === "yil" ? "yıl" : relative[2] === "ay" ? "ay" : "gün"} geçerli" ifadesi eklenerek hesaplandı.` };
  }
  return result;
}

const companyLabel = /\b(?:firma(?:\s*(?:adi|unvani))?|tedarikci|yuklenici|alt\s*yuklenici|musteri|isveren|idare|satici|alici|karsi taraf|supplier|vendor|customer|contractor|client|company|ticaret unvani|unvan|kurulus)\s*[:–—-]\s*/;
const entityMarker = /\b(?:a\.?\s?s\.(?!\w)|a\.s\b|anonim sirketi|ltd\.?\s*sti\.?|limited sirketi|san\.?\s*(?:ve\s*)?tic\.?(?:\s*(?:ltd\.?\s*sti\.?|a\.?\s?s\.?))?|gmbh|inc\.|\binc\b|llc|s\.p\.a\.|plc|corp\.|co\.,?\s*ltd\.?)/;

function isOwnCompany(value: string): boolean {
  const folded = foldText(value);
  return ownCompanyMarkers.some((marker) => folded.includes(marker));
}

function detectCompany(lines: string[], folded: string[]): { value: string; reason: string } | null {
  let entityCandidate: { value: string; reason: string } | null = null;
  for (const [index, line] of lines.entries()) {
    const labeled = companyLabel.exec(folded[index]);
    if (labeled) {
      const value = trimCompany(line.slice(labeled.index + labeled[0].length)).slice(0, limits.valueLength);
      if (value.length >= 2 && !isOwnCompany(value)) return { value, reason: `Metindeki "${line.slice(labeled.index, labeled.index + labeled[0].length).trim()}" etiketinden alındı.` };
    }
    if (entityCandidate) continue;
    const entity = entityMarker.exec(folded[index]);
    if (!entity) continue;
    let value = line.slice(0, entity.index + entity[0].length);
    const separator = Math.max(value.lastIndexOf(": "), value.lastIndexOf(" - "), value.lastIndexOf("; "));
    if (separator > 0 && value.length - separator > 4) value = value.slice(separator + 2);
    value = trimCompany(value.slice(-limits.valueLength));
    if (value.length >= 4 && !isOwnCompany(value)) entityCandidate = { value, reason: "Metindeki şirket unvanı deseninden (A.Ş., Ltd. Şti. vb.) alındı." };
  }
  return entityCandidate;
}

const projectLabel = /\b(?:proje(?:\s*(?:adi|kodu|no))?|project(?:\s*(?:name|code|no))?|isin adi|is adi)\s*[:–—-]\s*/;
const projectPhrase = /(?<![\p{L}\p{N}])((?:[\p{Lu}\p{N}][\p{L}\p{N}-]*|ve|ile|and|of)(?:[ \t]+(?:[\p{Lu}\p{N}][\p{L}\p{N}&-]*|ve|ile|and|of)){0,7}?[ \t]+(?:Projesi|Project|Hattı|İhalesi))(?![\p{L}])/u;

function detectProject(lines: string[], folded: string[], original: string): { value: string; reason: string } | null {
  for (const [index, line] of lines.entries()) {
    const labeled = projectLabel.exec(folded[index]);
    if (!labeled) continue;
    const value = trimValue(line.slice(labeled.index + labeled[0].length)).slice(0, limits.valueLength);
    if (value.length >= 2) return { value, reason: `Metindeki "${line.slice(labeled.index, labeled.index + labeled[0].length).trim()}" etiketinden alındı.` };
  }
  const phrase = projectPhrase.exec(original);
  if (phrase && phrase[1].length <= 100) return { value: collapse(phrase[1]), reason: "Metindeki proje adı deseninden alındı." };
  return null;
}

const titleKeywords = /\b(?:sozlesme|sertifika|fatura|prosedur|talimat|kilavuz|rapor|tutanak|teklif|sartname|protokol|yonetmelik|form|plan|proje|cizim|liste|beyanname|makbuz|dilekce|bildirim|taahhutname|garanti|kalite|contract|certificate|invoice|procedure|manual|report|specification|drawing)\b/;

function detectTitle(lines: string[], folded: string[], filename: string): { value: string; reason: string } {
  let best: { value: string; score: number } | null = null;
  for (const [index, line] of lines.slice(0, limits.titleLines).entries()) {
    let candidate = line;
    let score = index < 5 ? 1 : 0;
    const subject = /^konu\s*[:–—-]\s*/.exec(folded[index]);
    if (subject) {
      candidate = trimValue(line.slice(subject[0].length));
      score += 3;
    } else if (keyValueLine.test(folded[index])) continue;
    const words = candidate.split(" ").filter(Boolean);
    if (candidate.length < 6 || candidate.length > limits.titleLength || words.length < 2) continue;
    if (/[@]|https?:|www\./i.test(candidate) || candidate.endsWith(":")) continue;
    const letters = candidate.replace(/[^\p{L}]/gu, "");
    const digits = candidate.replace(/[^\p{N}]/gu, "");
    if (!letters.length || digits.length > candidate.length * 0.3) continue;
    if (titleKeywords.test(foldText(candidate))) score += 3;
    if (letters.replace(/[^\p{Lu}]/gu, "").length >= letters.length * 0.7) score += 2;
    // Cümle yapısındaki satırlar (nokta ile biten veya birden çok cümle içeren) başlık değildir.
    if (/[.!?]\s+\S/.test(candidate)) score -= 4;
    if (/[.!?]$/.test(candidate)) score -= 2;
    if (score >= 3 && (!best || score > best.score)) best = { value: candidate.replace(/[.:]+$/, "").slice(0, 250), score };
  }
  if (best) return { value: best.value, reason: "Belgenin ilk sayfasındaki başlık satırından alındı." };
  return { value: titleFromFilename(filename), reason: "Dosya adından türetildi." };
}

const confidentialMarkers = /\b(?:gizli|gizlidir|confidential|hizmete ozel|kisiye ozel|ticari sir)\b|\bt\.?c\.?\s*kimlik/;

const tagVocabulary: Array<[RegExp, string]> = [
  [/\biso 9001\b/, "ISO 9001"], [/\biso 14001\b/, "ISO 14001"], [/\biso 45001\b/, "ISO 45001"], [/\ben 10204\b/, "EN 10204"],
  [/\bkvkk\b/, "KVKK"], [/\bisg\b|\bis sagligi/, "İSG"], [/\bihale/, "ihale"], [/\bsartname/, "şartname"], [/\bteklif/, "teklif"],
  [/\btutanak/, "tutanak"], [/\brapor/, "rapor"], [/\bkilavuz/, "kılavuz"], [/\btalimat/, "talimat"], [/\begitim/, "eğitim"],
  [/\bgaranti/, "garanti"], [/\brevizyon/, "revizyon"], [/\bhakedis/, "hakediş"], [/\bmetraj/, "metraj"], [/\bprotokol/, "protokol"],
  [/\berp\b/, "ERP"], [/\benvanter/, "envanter"], [/\bbakim\b/, "bakım"], [/\bkalibrasyon/, "kalibrasyon"], [/\bdenetim/, "denetim"],
  [/\byht\b/, "YHT"], [/\bsinyalizasyon/, "sinyalizasyon"], [/\bkatener/, "katener"], [/\belektrifikasyon/, "elektrifikasyon"],
  [/\bustyapi/, "üstyapı"], [/\baltyapi/, "altyapı"], [/\bdemiryolu/, "demiryolu"],
];
const filenameStopWords = new Set(["ve", "ile", "the", "and", "for", "bolum", "rev", "final", "son", "yeni", "new", "copy", "kopya", "taslak", "draft", "scan", "img", "image", "doc", "dosya", "file", "belge", "document", "pdf", "docx"]);

function detectTags(foldedText: string, filename: string, title: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  const push = (tag: string) => {
    const key = foldText(tag);
    if (seen.has(key) || tags.length >= limits.tags) return;
    seen.add(key);
    tags.push(tag);
  };
  for (const [pattern, label] of tagVocabulary) if (pattern.test(foldedText)) push(label);
  const tokens = titleFromFilename(filename).split(" ");
  let fromFilename = 0;
  for (const token of tokens) {
    if (fromFilename >= limits.filenameTags) break;
    const key = foldText(token);
    if (token.length < 3 || /\d/.test(token) || filenameStopWords.has(key) || ownCompanyMarkers.includes(key)) continue;
    if (!seen.has(key)) fromFilename += 1;
    push(token);
  }
  void title;
  return tags;
}

function summarize(lines: string[], title: string): string {
  const body = lines.filter((line) => line !== title && !keyValueLine.test(line)).join(" ");
  if (body.length < 20) return "";
  const sentences = body.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.length >= 3);
  let summary = "";
  for (const sentence of sentences) {
    if (summary && summary.length + sentence.length + 1 > limits.notesLength) break;
    summary = summary ? `${summary} ${sentence}` : sentence;
    if (summary.split(/(?<=[.!?])\s+/).length >= 2) break;
  }
  summary = summary.slice(0, limits.notesLength).trim();
  return summary ? `Otomatik özet: ${summary}` : "";
}

/** Çıkarılan metin (ilk sayfalar yeterlidir) ve dosya adından belge bilgisi önerir. */
export function suggestDocumentMetadata(input: { filename?: string; text: string }): MetadataSuggestions {
  const filename = input.filename?.trim() ?? "";
  const lines = input.text.split(/\r?\n/).map(collapse).filter(Boolean);
  const folded = lines.map(foldText);
  const foldedText = folded.join("\n");
  const fields: Partial<DocumentMetadata> = {};
  const reasons: Partial<Record<SuggestedField, string>> = {};

  const title = detectTitle(lines, folded, filename || "Belge");
  fields.title = title.value;
  reasons.title = title.reason;

  const type = detectType(foldedText, foldText(filename));
  if (type.type !== "Diğer") {
    fields.type = type.type;
    reasons.type = type.reason;
  }

  const number = detectNumber(lines, folded, type.type);
  if (number) {
    fields.number = number.value;
    fields.externalNumber = number.value;
    reasons.number = number.reason;
    reasons.externalNumber = number.reason;
  }

  const dates = detectDates(foldedText);
  if (dates.documentDate) {
    fields.documentDate = dates.documentDate.value;
    reasons.documentDate = dates.documentDate.reason;
  }
  if (dates.expiry) {
    fields.expiry = dates.expiry.value;
    reasons.expiry = dates.expiry.reason;
  }

  const company = detectCompany(lines, folded);
  if (company) {
    fields.company = company.value;
    reasons.company = company.reason;
  }

  const project = detectProject(lines, folded, lines.join("\n"));
  if (project) {
    fields.project = project.value;
    reasons.project = project.reason;
  }

  if (confidentialMarkers.test(foldedText) || type.type === "Personel belgesi") {
    fields.confidentiality = "CONFIDENTIAL";
    reasons.confidentiality = type.type === "Personel belgesi" && !confidentialMarkers.test(foldedText) ? "Personel belgeleri varsayılan olarak gizli sınıflandırılır." : "Metinde gizlilik ibaresi veya kişisel veri işareti bulundu.";
  }

  const tags = detectTags(foldedText, filename, title.value);
  if (tags.length) {
    fields.tags = tags.join(", ");
    reasons.tags = "Metindeki anahtar kelimelerden ve dosya adından türetildi.";
  }

  const notes = summarize(lines, title.value);
  if (notes) {
    fields.notes = notes;
    reasons.notes = "Belgenin ilk cümlelerinden otomatik özet.";
  }

  const count = Object.keys(fields).length;
  return {
    fields,
    reasons,
    typeConfidence: type.confidence,
    method: `Belge içeriği ve dosya adından kural tabanlı ${count} alan önerildi. Öneriler istatistiksel doğruluk garantisi değildir; kaynak belgeyle doğrulayın.`,
  };
}
