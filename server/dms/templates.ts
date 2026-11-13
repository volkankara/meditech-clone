import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { z } from "zod";
import { XMLValidator } from "fast-xml-parser";
import { AppError } from "../lib/errors.js";
import { validateDocumentFile } from "./files.js";
import type { DocumentMetadata } from "./domain.js";
import type { FieldDefinition } from "./dynamic-metadata.js";

const placeholder = /^[a-z][a-z0-9_]{0,59}$/;
export const templateBindingsSchema = z.record(z.string().regex(placeholder).refine((key) => !["constructor", "prototype", "__proto__"].includes(key)), z.string().regex(/^(title|number|externalNumber|externalIssuer|company|project|documentDate|expiry|tags|notes|companySnapshot\.(name|taxNumber|taxOffice|address|phone|email)|dynamic\.[a-z][a-z0-9_]{0,59})$/))
  .refine((bindings) => Object.keys(bindings).length <= 100, "En fazla 100 şablon alanı kullanılabilir.");
export type TemplateBindings = z.infer<typeof templateBindingsSchema>;
const tokenPattern = () => /\{\{\s*([a-z][a-z0-9_]{0,59})\s*\}\}/g;
const xmlEscape = (value: string) => Array.from(value).filter((character) => { const code = character.charCodeAt(0); return code > 31 || code === 9 || code === 10 || code === 13; }).join("").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const xmlDecode = (value: string) => value.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-f]+|#[0-9]+);/gi, (_, entity: string) => {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  if (named[entity]) return named[entity];
  const code = parseInt(entity.slice(entity[1]?.toLowerCase() === "x" ? 2 : 1), entity[1]?.toLowerCase() === "x" ? 16 : 10);
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "�";
});
const partIsText = (name: string) => /^word\/(document|header[0-9]*|footer[0-9]*|footnotes|endnotes)\.xml$/.test(name);
const invalid = (message: string) => new AppError(400, "DOCUMENT_TEMPLATE_INVALID", message);

/** Replaces only text runs, including placeholders Word split across runs. Formatting, tables and images remain intact. */
function transformPart(xml: string, replace: ((key: string) => string) | undefined, found: Set<string>): string {
  return xml.replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, (paragraph) => {
    const nodes = [...paragraph.matchAll(/<w:t\b([^>]*)>([\s\S]*?)<\/w:t>/g)].map((match) => { const value = xmlDecode(match[2]); return { start: match.index!, length: match[0].length, attributes: match[1], value, originalLength: value.length, offset: 0 }; });
    let offset = 0;
    for (const node of nodes) { node.offset = offset; offset += node.value.length; }
    const text = nodes.map((node) => node.value).join("");
    const matches = [...text.matchAll(tokenPattern())];
    for (const match of matches) found.add(match[1]);
    if (found.size > 100 || matches.length > 2000) throw invalid("Şablon çok fazla değişken içeriyor.");
    if (!replace || !matches.length) return paragraph;
    const replacements = matches.map((match) => ({ match, value: replace(match[1]) }));
    for (const { match, value } of replacements.reverse()) {
      const start = match.index!, end = start + match[0].length;
      for (const node of nodes) {
        const originalEnd = node.offset + node.originalLength;
        if (node.offset >= end || originalEnd <= start) continue;
        const from = Math.max(0, start - node.offset), through = Math.min(originalEnd - node.offset, end - node.offset);
        node.value = node.value.slice(0, from) + (start >= node.offset ? value : "") + node.value.slice(through);
      }
    }
    let output = paragraph;
    for (const node of nodes.reverse()) {
      const attributes = node.attributes.replace(/\s+xml:space\s*=\s*["'][^"']*["']/g, "");
      const value = xmlEscape(node.value).replace(/\r\n|\r|\n/g, '</w:t><w:br/><w:t xml:space="preserve">');
      output = output.slice(0, node.start) + `<w:t${attributes} xml:space="preserve">${value}</w:t>` + output.slice(node.start + node.length);
    }
    return output;
  });
}

function readTemplate(bytes: Buffer) {
  validateDocumentFile("sablon.docx", bytes, 20 * 1024 * 1024);
  const files = unzipSync(bytes);
  if (!files["word/document.xml"]) throw invalid("Şablon geçerli bir DOCX olmalıdır.");
  for (const [name, content] of Object.entries(files)) if (partIsText(name) && XMLValidator.validate(strFromU8(content)) !== true) throw invalid("Şablonun Word içeriği bozuk. Dosyayı Word'de yeniden kaydedip yükleyin.");
  return files;
}
export function inspectTemplate(bytes: Buffer): string[] {
  const files = readTemplate(bytes), found = new Set<string>();
  for (const [name, content] of Object.entries(files)) if (partIsText(name)) transformPart(strFromU8(content), undefined, found);
  return [...found].sort();
}
export function validateTemplateBindings(placeholders: string[], bindings: TemplateBindings, fields: FieldDefinition[]) {
  const allowedDynamic = new Set(fields.map((field) => `dynamic.${field.key}`));
  const parsed = templateBindingsSchema.parse(bindings);
  if (placeholders.some((key) => !Object.hasOwn(parsed, key)) || Object.keys(parsed).some((key) => !placeholders.includes(key))) throw invalid("Şablondaki her değişkeni bir belge alanıyla eşleştirin.");
  if (Object.values(parsed).some((path) => path.startsWith("dynamic.") && !allowedDynamic.has(path))) throw invalid("Şablon alanı seçilen belge türünde bulunamadı.");
  return parsed;
}
export function renderTemplate(bytes: Buffer, bindings: TemplateBindings, metadata: DocumentMetadata): Buffer {
  const parsed = templateBindingsSchema.parse(bindings), files = readTemplate(bytes), found = new Set<string>();
  let remainingBytes = 8 * 1024 * 1024, remainingReplacements = 10_000;
  const value = (key: string) => {
    if (!Object.hasOwn(parsed, key)) throw invalid(`Şablon değişkeni eşleştirilmedi: ${key}`);
    const path = parsed[key];
    const result = path.startsWith("dynamic.") ? metadata.dynamicMetadata?.[path.slice(8)] : path.startsWith("companySnapshot.") ? metadata.companySnapshot?.[path.slice(16) as "name" | "taxNumber" | "taxOffice" | "address" | "phone" | "email"] : metadata[path as keyof DocumentMetadata];
    const text = result === undefined || result === null ? "" : Array.isArray(result) ? result.join(", ") : String(result);
    remainingBytes -= Buffer.byteLength(xmlEscape(text), "utf8");
    if (--remainingReplacements < 0 || remainingBytes < 0) throw invalid("Şablon çok fazla tekrar veya çok büyük alan içeriği üretiyor. Şablonu küçültün.");
    return text;
  };
  for (const [name, content] of Object.entries(files)) if (partIsText(name)) files[name] = strToU8(transformPart(strFromU8(content), value, found));
  if (Object.keys(parsed).some((key) => !found.has(key))) throw invalid("Şablon değişkenleri dosyayla eşleşmiyor.");
  return Buffer.from(zipSync(files));
}
