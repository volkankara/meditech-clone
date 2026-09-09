import { strToU8, zipSync } from "fflate";
import type { ContractPage } from "./contract-domain.js";

// XML 1.0 içinde geçersiz kontrol karakterleri atılır; kalan özel karakterler kaçırılır.
const isXmlControlCharacter = (code: number): boolean => code <= 8 || code === 11 || code === 12 || (code >= 14 && code <= 31);
const escapeXml = (value: string): string => Array.from(value)
  .filter((character) => !isXmlControlCharacter(character.charCodeAt(0)))
  .join("")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;")
  .replace(/'/g, "&apos;");

/**
 * Sayfa metinlerinden düz bir Word (DOCX) taslağı üretir. Biçim, tablolar, görseller ve imzalar korunmaz;
 * her sayfa/bölüm sayfa sonu ile ayrılır.
 */
export function buildContractDocx(pages: ContractPage[]): Buffer {
  const body = pages
    .map((page, index) => (index ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : "")
      + page.text.split("\n").map((line) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`).join(""))
    .join("");
  const zipped = zipSync({
    "[Content_Types].xml": strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    "_rels/.rels": strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`),
  }, { level: 6 });
  return Buffer.from(zipped.buffer, zipped.byteOffset, zipped.byteLength);
}
